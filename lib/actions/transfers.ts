"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdminProfile, requireProfile } from "@/lib/queries/session";
import { logAudit } from "@/lib/actions/audit";
import { createDedicatedAccount, paystackKeyFor, upsertDvaCustomer } from "@/lib/api-platform/providers/paystack-api";
import { normalizePhone } from "@/lib/api-platform/validate";
import { claimEarlyTransfer, claimTransfer, EARLY_TRANSFER_MINUTES, syncTransfersFromPaystack, type IncomingTransfer } from "@/lib/transfers";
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
  // Ask Paystack too (every 15 s at most), in case its notice was lost.
  await syncTransfersFromPaystack(createAdminClient(), org.id);
  return readWait(waitId, org.id);
}

export async function cancelTransferWait(waitId: string): Promise<void> {
  const { org } = await requireTill();
  await createAdminClient().from("transfer_waits").update({ status: "cancelled" }).eq("id", waitId).eq("org_id", org.id).eq("status", "waiting");
}

// The cashier can see the money arrived (bank alert or app) but the bank's
// confirmation hasn't reached us: they approve it themselves. Recorded in
// the audit log with their name; the sale notes say it wasn't bank-confirmed.
export async function approveTransferWaitManually(waitId: string): Promise<{ amount: number; approvedBy: string }> {
  const { profile, org } = await requireTill();
  const admin = createAdminClient();
  const { data: won } = await admin
    .from("transfer_waits")
    .update({ status: "received" })
    .eq("id", waitId)
    .eq("org_id", org.id)
    .eq("status", "waiting")
    .select("id, amount");
  if (!won?.length) {
    const current = await readWait(waitId, org.id);
    if (current.status === "received") throw userError("This payment was already confirmed.");
    throw userError("This payment request has ended. Start it again.");
  }
  const amount = Number(won[0].amount);
  const approvedBy = `${profile.first_name} ${profile.last_name}`.trim() || "staff";
  const { data: branch } = profile.branch_id ? await admin.from("warehouses").select("name").eq("id", profile.branch_id).maybeSingle() : { data: null };
  void logAudit({
    orgId: org.id,
    actorId: profile.id,
    actorName: approvedBy,
    actorRole: profile.role,
    action: "transfers.payment_approved_manually",
    module: "Sales",
    entityType: "transfer_wait",
    entityId: waitId,
    entityLabel: `Payment of ${amount} approved without bank confirmation`,
    newValue: { amount },
    branchId: profile.branch_id ?? null,
    branchName: branch?.name ?? null,
  });
  return { amount, approvedBy };
}

export interface LinkableSale {
  id: string;
  total: number;
  createdAt: string;
  customer: string;
  branch: string | null;
}

// Recent sales a payment could belong to: last 7 days, not already paid by a
// linked payment, closest amount first. Branch staff see their branch only.
export async function listLinkableSales(transferId: string): Promise<LinkableSale[]> {
  const { profile, org } = await requireTill();
  const admin = createAdminClient();
  const { data: t } = await admin.from("incoming_transfers").select("amount").eq("id", transferId).eq("org_id", org.id).maybeSingle();
  if (!t) throw userError("Payment not found.");
  const isAdmin = ["owner", "admin"].includes(profile.role);
  let q = admin
    .from("sales")
    .select("id, total, created_at, walk_in_name, warehouse_id, customers(name), warehouses(name)")
    .eq("org_id", org.id)
    .gte("created_at", new Date(Date.now() - 7 * 86_400_000).toISOString())
    .order("created_at", { ascending: false })
    .limit(200);
  if (!isAdmin && profile.branch_id) q = q.eq("warehouse_id", profile.branch_id);
  const { data: sales } = await q;
  const ids = (sales ?? []).map((x) => x.id);
  const { data: taken } = ids.length ? await admin.from("incoming_transfers").select("sale_id").in("sale_id", ids) : { data: [] as { sale_id: string | null }[] };
  const used = new Set((taken ?? []).map((x) => x.sale_id));
  const amount = Number(t.amount);
  return (sales ?? [])
    .filter((x) => !used.has(x.id))
    .map((x) => {
      const rel = x as unknown as { customers: { name: string } | null; warehouses: { name: string } | null };
      return { id: x.id, total: Number(x.total), createdAt: x.created_at, customer: rel.customers?.name || x.walk_in_name || "Walk-in customer", branch: rel.warehouses?.name ?? null };
    })
    .sort((a, b) => Math.abs(a.total - amount) - Math.abs(b.total - amount) || b.createdAt.localeCompare(a.createdAt))
    .slice(0, 15);
}

// Joins a payment to the sale it paid for (Payments page). Recorded in the
// audit log; a payment can be linked once.
export async function linkPaymentToSale(transferId: string, saleId: string): Promise<void> {
  const { profile, org } = await requireTill();
  const admin = createAdminClient();
  const isAdmin = ["owner", "admin"].includes(profile.role);
  const { data: sale } = await admin.from("sales").select("id, total, warehouse_id").eq("id", saleId).eq("org_id", org.id).maybeSingle();
  if (!sale) throw userError("Sale not found.");
  if (!isAdmin && profile.branch_id && sale.warehouse_id !== profile.branch_id) throw userError("That sale belongs to another branch.");
  const { data: won } = await admin.from("incoming_transfers").update({ sale_id: saleId }).eq("id", transferId).eq("org_id", org.id).is("sale_id", null).select("amount");
  if (!won?.length) throw userError("This payment is already linked to a sale.");
  const actorName = `${profile.first_name} ${profile.last_name}`.trim() || "staff";
  void logAudit({
    orgId: org.id,
    actorId: profile.id,
    actorName,
    actorRole: profile.role,
    action: "transfers.payment_linked",
    module: "Sales",
    entityType: "sale",
    entityId: saleId,
    entityLabel: `Payment of ${Number(won[0].amount)} linked to a sale of ${Number(sale.total)}`,
    newValue: { transferId, saleId },
    branchId: sale.warehouse_id ?? null,
  });
  revalidatePath("/transfers");
}

// Transfers nobody has claimed yet (e.g. the customer sent a rounded amount).
export async function listUnclaimedTransfers(): Promise<IncomingTransfer[]> {
  const { org } = await requireTill();
  await syncTransfersFromPaystack(createAdminClient(), org.id, 5_000);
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
  branchId: string | null;
  branchName: string | null;
}

export interface PaymentsBoard {
  rows: TransferRow[];
  today: { total: number; count: number };
  last7: { total: number; count: number };
  month: { total: number; count: number };
  unlinkedToday: number;
  // Owner/admin: every branch, with a filter. Branch staff: their branch only.
  scope: { kind: "all"; branches: { id: string; name: string }[]; selected: string | null } | { kind: "branch"; name: string };
}

const localDay = (iso: string | Date, tz: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

// Everything paid into the business by transfer or QR code, with running
// totals in the business's own time zone. Each payment belongs to the branch
// of the sale it paid for, or else the branch of the till that waited for
// it; counter-code payments not yet linked to a sale belong to no branch.
// Branch staff see their own branch (plus today's unlinked payments, so they
// can spot one their customer made); owners/admins see all and can filter.
export async function getPaymentsBoard(branchFilter?: string | null): Promise<PaymentsBoard> {
  const { profile, org } = await requireTill();
  const isAdmin = ["owner", "admin"].includes(profile.role);
  const myBranch = !isAdmin ? ((profile as { branch_id?: string | null }).branch_id ?? null) : null;
  const tz = org.timezone || "Africa/Lagos";
  const admin = createAdminClient();
  await syncTransfersFromPaystack(admin, org.id, 30_000);
  const since = new Date(Date.now() - 32 * 86_400_000).toISOString();
  const cols = "id, amount, sender_name, sender_bank, received_at, sale_id, wait_id, narration";
  let res = await admin.from("incoming_transfers").select(`${cols}, channel`).eq("org_id", org.id).gte("received_at", since).order("received_at", { ascending: false }).limit(5000);
  // Before the QR migration there is no channel column: everything is a transfer.
  if (res.error) res = (await admin.from("incoming_transfers").select(cols).eq("org_id", org.id).gte("received_at", since).order("received_at", { ascending: false }).limit(5000)) as typeof res;
  let raw = res.data ?? [];
  if (raw.length === 0) {
    // Nothing this month: still show the last payments, however old.
    raw = ((await admin.from("incoming_transfers").select(cols).eq("org_id", org.id).order("received_at", { ascending: false }).limit(100)).data ?? []) as typeof raw;
  }

  // Which branch each payment belongs to.
  const saleIds = [...new Set(raw.map((r) => r.sale_id).filter(Boolean))] as string[];
  const waitIds = [...new Set(raw.map((r) => r.wait_id).filter(Boolean))] as string[];
  const [{ data: sales }, { data: waits }, { data: warehouses }] = await Promise.all([
    saleIds.length ? admin.from("sales").select("id, warehouse_id").in("id", saleIds) : Promise.resolve({ data: [] as { id: string; warehouse_id: string | null }[] }),
    waitIds.length ? admin.from("transfer_waits").select("id, created_by").in("id", waitIds) : Promise.resolve({ data: [] as { id: string; created_by: string | null }[] }),
    admin.from("warehouses").select("id, name, status").eq("org_id", org.id).order("name"),
  ]);
  const creators = [...new Set((waits ?? []).map((w) => w.created_by).filter(Boolean))] as string[];
  const { data: staff } = creators.length ? await admin.from("profiles").select("id, branch_id").in("id", creators) : { data: [] as { id: string; branch_id: string | null }[] };
  const saleBranch = new Map((sales ?? []).map((x) => [x.id, x.warehouse_id]));
  const staffBranch = new Map((staff ?? []).map((x) => [x.id, x.branch_id]));
  const waitBranch = new Map((waits ?? []).map((w) => [w.id, w.created_by ? (staffBranch.get(w.created_by) ?? null) : null]));
  const branchName = new Map((warehouses ?? []).map((w) => [w.id, w.name]));

  const today = localDay(new Date(), tz);
  const all: TransferRow[] = raw.map((t) => {
    const branchId = (t.sale_id ? saleBranch.get(t.sale_id) : null) ?? (t.wait_id ? waitBranch.get(t.wait_id) : null) ?? null;
    return {
      id: t.id,
      amount: Number(t.amount),
      sender_name: t.sender_name,
      sender_bank: t.sender_bank,
      received_at: t.received_at,
      sale_id: t.sale_id,
      narration: t.narration,
      channel: (t as { channel?: string }).channel === "qr" ? "qr" : "transfer",
      branchId,
      branchName: branchId ? (branchName.get(branchId) ?? null) : null,
    };
  });

  let mine: TransferRow[];
  let counted: TransferRow[];
  let selected: string | null = null;
  if (myBranch) {
    // Their branch's payments plus any not yet tied to a branch (counter
    // code, or not linked to a sale yet): those may well be theirs, and a
    // branch should see money as it lands, not only after it's linked.
    counted = all.filter((r) => r.branchId === myBranch || !r.branchId);
    mine = counted;
  } else {
    selected = branchFilter === "none" || (branchFilter && branchName.has(branchFilter)) ? branchFilter : null;
    counted = selected === "none" ? all.filter((r) => !r.branchId) : selected ? all.filter((r) => r.branchId === selected) : all;
    mine = counted;
  }

  const weekStart = localDay(new Date(Date.now() - 6 * 86_400_000), tz);
  const month = today.slice(0, 7);
  const sum = (rows: TransferRow[]) => ({ total: Math.round(rows.reduce((a, r) => a + r.amount, 0) * 100) / 100, count: rows.length });
  return {
    rows: mine.slice(0, 100),
    today: sum(counted.filter((r) => localDay(r.received_at, tz) === today)),
    last7: sum(counted.filter((r) => localDay(r.received_at, tz) >= weekStart)),
    month: sum(counted.filter((r) => localDay(r.received_at, tz).startsWith(month))),
    unlinkedToday: mine.filter((r) => !r.sale_id && localDay(r.received_at, tz) === today).length,
    scope: myBranch
      ? { kind: "branch", name: branchName.get(myBranch) ?? "Your branch" }
      : { kind: "all", branches: (warehouses ?? []).filter((w) => w.status === "active" || w.id === selected).map((w) => ({ id: w.id, name: w.name })), selected },
  };
}
