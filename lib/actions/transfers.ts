"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdminProfile, requireProfile } from "@/lib/queries/session";
import { logAudit } from "@/lib/actions/audit";
import { createDedicatedAccount, paystackKeyFor, upsertDvaCustomer } from "@/lib/api-platform/providers/paystack-api";
import { normalizePhone } from "@/lib/api-platform/validate";
import { claimEarlyTransfer, claimTransfer, EARLY_TRANSFER_MINUTES, type IncomingTransfer } from "@/lib/transfers";
import { userError } from "@/lib/user-error";

export interface TransferAccount {
  accountNumber: string;
  accountName: string;
  bankName: string;
}

async function requireTill() {
  const ctx = await requireProfile();
  if (ctx.profile.role === "warehouse") throw userError("Warehouse accounts can't take payments.");
  return ctx;
}

export async function getTransferAccount(): Promise<TransferAccount | null> {
  const { org } = await requireProfile();
  const { data } = await createAdminClient()
    .from("transfer_accounts")
    .select("account_number, account_name, bank_name")
    .eq("org_id", org.id)
    .eq("active", true)
    .maybeSingle();
  return data ? { accountNumber: data.account_number, accountName: data.account_name, bankName: data.bank_name } : null;
}

// The code in this business's pay-by-QR links, once its bank is connected
// (QR payments settle there). Null before that, or before the QR migration.
export async function getPayCode(): Promise<string | null> {
  const { org } = await requireProfile();
  const { data, error } = await createAdminClient().from("storefronts").select("pay_code, subaccount_code").eq("org_id", org.id).maybeSingle();
  if (error || !data?.subaccount_code) return null;
  return (data as { pay_code?: string | null }).pay_code ?? null;
}

// Owner/admin: get the business its own account number. Money settles to the
// bank already connected on the Online Shop page (Paystack subaccount).
export async function setupTransferAccount(input: { phone: string }): Promise<TransferAccount> {
  const { profile, org } = await requireAdminProfile();
  const admin = createAdminClient();
  const existing = await getTransferAccount();
  if (existing) return existing;

  const phone = normalizePhone(input.phone.trim());
  if (!phone) throw userError("Enter a valid phone number.");
  const { data: store } = await admin.from("storefronts").select("subaccount_code").eq("org_id", org.id).maybeSingle();
  if (!store?.subaccount_code) throw userError("First connect your bank on the Online Shop page. Transfers settle to that bank.");
  const key = paystackKeyFor("live");
  if (!key) throw userError("Payments aren't set up yet.");

  let account;
  try {
    const customer = await upsertDvaCustomer(key, {
      // One Paystack customer per business, never shared with billing.
      email: `transfers+${org.id}@royalinventra.com.ng`,
      firstName: profile.first_name || org.name,
      lastName: profile.last_name || "Business",
      phone: `+${phone.replace(/^\+/, "")}`,
      metadata: { purpose: "shop_transfers", business_id: org.id },
    });
    const dva = await createDedicatedAccount(key, { customerCode: customer.customer_code, subaccount: store.subaccount_code });
    account = { customer, dva };
  } catch (err) {
    console.error("[Inventra] dedicated account setup failed:", org.id, err);
    const msg = err instanceof Error ? err.message : "";
    throw userError(
      /not (enabled|available)|feature|contact/i.test(msg)
        ? "Automatic transfers aren't switched on for Inventra's Paystack yet. Please try again later."
        : `Could not create your account number. ${msg}`.trim(),
    );
  }

  const row = {
    org_id: org.id,
    paystack_customer_code: account.customer.customer_code,
    dedicated_account_id: account.dva.id,
    account_number: account.dva.account_number,
    account_name: account.dva.account_name,
    bank_name: account.dva.bank?.name ?? "Bank",
  };
  const { error } = await admin.from("transfer_accounts").upsert(row);
  if (error) throw userError("Your account number was created but could not be saved. Please try again.");
  void logAudit({
    orgId: org.id,
    actorId: profile.id,
    actorName: `${profile.first_name} ${profile.last_name}`,
    actorRole: profile.role,
    action: "transfers.account_created",
    module: "Settings",
    entityType: "transfer_account",
    entityId: org.id,
    entityLabel: `${row.bank_name} ${row.account_number}`,
  });
  revalidatePath("/transfers");
  return { accountNumber: row.account_number, accountName: row.account_name, bankName: row.bank_name };
}

export interface WaitState {
  waitId: string;
  status: "waiting" | "received" | "cancelled";
  transfer: IncomingTransfer | null;
}

async function readWait(waitId: string, orgId: string): Promise<WaitState> {
  const admin = createAdminClient();
  const { data: wait } = await admin.from("transfer_waits").select("id, status, transfer_id").eq("id", waitId).eq("org_id", orgId).maybeSingle();
  if (!wait) throw userError("This payment request no longer exists.");
  let transfer: IncomingTransfer | null = null;
  if (wait.transfer_id) {
    const { data } = await admin.from("incoming_transfers").select("id, amount, sender_name, sender_bank, received_at").eq("id", wait.transfer_id).single();
    if (data) transfer = { ...data, amount: Number(data.amount) };
  }
  return { waitId: wait.id, status: wait.status as WaitState["status"], transfer };
}

export async function startTransferWait(amount: number): Promise<WaitState> {
  const { profile, org } = await requireTill();
  const value = Math.round(amount * 100) / 100;
  if (!(value > 0)) throw userError("Amount must be more than zero.");
  const admin = createAdminClient();
  const { data: wait, error } = await admin
    .from("transfer_waits")
    .insert({ org_id: org.id, amount: value, created_by: profile.id })
    .select("id, org_id, amount")
    .single();
  if (error || !wait) throw userError("Could not start waiting for the transfer.");
  await claimEarlyTransfer(admin, { id: wait.id, org_id: wait.org_id, amount: Number(wait.amount) });
  return readWait(wait.id, org.id);
}

export async function checkTransferWait(waitId: string): Promise<WaitState> {
  const { org } = await requireTill();
  return readWait(waitId, org.id);
}

export async function cancelTransferWait(waitId: string): Promise<void> {
  const { org } = await requireTill();
  await createAdminClient().from("transfer_waits").update({ status: "cancelled" }).eq("id", waitId).eq("org_id", org.id).eq("status", "waiting");
}

// Transfers nobody has claimed yet (e.g. the customer sent a rounded amount).
export async function listUnclaimedTransfers(): Promise<IncomingTransfer[]> {
  const { org } = await requireTill();
  const { data } = await createAdminClient()
    .from("incoming_transfers")
    .select("id, amount, sender_name, sender_bank, received_at")
    .eq("org_id", org.id)
    .is("wait_id", null)
    .is("sale_id", null)
    .gte("received_at", new Date(Date.now() - EARLY_TRANSFER_MINUTES * 3 * 60_000).toISOString())
    .order("received_at", { ascending: false })
    .limit(10);
  return (data ?? []).map((t) => ({ ...t, amount: Number(t.amount) }));
}

export async function pickTransferForWait(waitId: string, transferId: string): Promise<WaitState> {
  const { org } = await requireTill();
  const ok = await claimTransfer(createAdminClient(), { id: waitId, org_id: org.id }, transferId);
  if (!ok) throw userError("That transfer has already been used.");
  return readWait(waitId, org.id);
}

// After the sale is recorded, tie the transfer to it (receipt and reports).
export async function attachTransferToSale(waitId: string, saleId: string): Promise<void> {
  const { org } = await requireTill();
  const admin = createAdminClient();
  const { data: sale } = await admin.from("sales").select("id").eq("id", saleId).eq("org_id", org.id).maybeSingle();
  if (!sale) return;
  await admin.from("incoming_transfers").update({ sale_id: saleId }).eq("wait_id", waitId).eq("org_id", org.id).is("sale_id", null);
}

export interface TransferRow extends IncomingTransfer {
  sale_id: string | null;
  narration: string | null;
  channel: "transfer" | "qr";
}

export interface PaymentsBoard {
  rows: TransferRow[];
  today: { total: number; count: number };
  last7: { total: number; count: number };
  month: { total: number; count: number };
  unlinkedToday: number;
}

const localDay = (iso: string | Date, tz: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

// Everything paid into the business by transfer or QR code: running totals
// (in the business's own time zone) and the latest payments.
export async function getPaymentsBoard(): Promise<PaymentsBoard> {
  const { org } = await requireAdminProfile();
  const tz = org.timezone || "Africa/Lagos";
  const admin = createAdminClient();
  const since = new Date(Date.now() - 32 * 86_400_000).toISOString();
  const cols = "id, amount, sender_name, sender_bank, received_at, sale_id, narration";
  let res = await admin.from("incoming_transfers").select(`${cols}, channel`).eq("org_id", org.id).gte("received_at", since).order("received_at", { ascending: false }).limit(5000);
  // Before the QR migration there is no channel column: everything is a transfer.
  if (res.error) res = (await admin.from("incoming_transfers").select(cols).eq("org_id", org.id).gte("received_at", since).order("received_at", { ascending: false }).limit(5000)) as typeof res;
  let all = (res.data ?? []).map((t) => ({ ...t, amount: Number(t.amount), channel: ((t as { channel?: string }).channel === "qr" ? "qr" : "transfer") as TransferRow["channel"] }));
  if (all.length === 0) {
    // Nothing this month: still show the last payments, however old.
    const older = await admin.from("incoming_transfers").select(cols).eq("org_id", org.id).order("received_at", { ascending: false }).limit(100);
    all = (older.data ?? []).map((t) => ({ ...t, amount: Number(t.amount), channel: "transfer" as const }));
  }

  const today = localDay(new Date(), tz);
  const weekStart = localDay(new Date(Date.now() - 6 * 86_400_000), tz);
  const month = today.slice(0, 7);
  const sum = (rows: TransferRow[]) => ({ total: Math.round(rows.reduce((a, r) => a + r.amount, 0) * 100) / 100, count: rows.length });
  const todays = all.filter((r) => localDay(r.received_at, tz) === today);
  return {
    rows: all.slice(0, 100),
    today: sum(todays),
    last7: sum(all.filter((r) => localDay(r.received_at, tz) >= weekStart)),
    month: sum(all.filter((r) => localDay(r.received_at, tz).startsWith(month))),
    unlinkedToday: todays.filter((r) => !r.sale_id).length,
  };
}
