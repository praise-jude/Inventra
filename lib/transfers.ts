import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { userError } from "@/lib/user-error";
import { getCustomerId, listSuccessfulTransactions } from "@/lib/api-platform/providers/paystack-api";

type Admin = ReturnType<typeof createAdminClient>;

// A till waits this long for a transfer; a transfer that arrived before the
// cashier pressed "Wait for transfer" can still be claimed for this long.
export const WAIT_MINUTES = 30;
export const EARLY_TRANSFER_MINUTES = 20;

export interface IncomingTransfer {
  id: string;
  amount: number;
  sender_name: string | null;
  sender_bank: string | null;
  received_at: string;
}

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

// Called when Paystack reports a transfer: give it to the oldest till that
// is waiting for exactly this amount. Conditional updates make two
// simultaneous transfers of the same amount land on different tills.
export async function matchTransferToWait(admin: Admin, transfer: { id: string; org_id: string; amount: number }): Promise<string | null> {
  const { data: waits } = await admin
    .from("transfer_waits")
    .select("id")
    .eq("org_id", transfer.org_id)
    .eq("status", "waiting")
    .eq("amount", transfer.amount)
    .gte("created_at", minutesAgo(WAIT_MINUTES))
    .order("created_at", { ascending: true })
    .limit(5);
  for (const w of waits ?? []) {
    const { data: won } = await admin
      .from("transfer_waits")
      .update({ status: "received", transfer_id: transfer.id })
      .eq("id", w.id)
      .eq("status", "waiting")
      .select("id");
    if (won?.length) {
      await admin.from("incoming_transfers").update({ wait_id: w.id }).eq("id", transfer.id);
      return w.id;
    }
  }
  return null;
}

// Called when a till starts waiting: the customer may already have sent it.
export async function claimEarlyTransfer(admin: Admin, wait: { id: string; org_id: string; amount: number }): Promise<boolean> {
  const { data: transfers } = await admin
    .from("incoming_transfers")
    .select("id")
    .eq("org_id", wait.org_id)
    .eq("amount", wait.amount)
    .is("wait_id", null)
    .is("sale_id", null)
    .gte("received_at", minutesAgo(EARLY_TRANSFER_MINUTES))
    .order("received_at", { ascending: true })
    .limit(5);
  for (const t of transfers ?? []) {
    if (await claimTransfer(admin, wait, t.id)) return true;
  }
  return false;
}

// Gives one specific unclaimed transfer to a waiting till.
export async function claimTransfer(admin: Admin, wait: { id: string; org_id: string }, transferId: string): Promise<boolean> {
  const { data: won } = await admin
    .from("incoming_transfers")
    .update({ wait_id: wait.id })
    .eq("id", transferId)
    .eq("org_id", wait.org_id)
    .is("wait_id", null)
    .is("sale_id", null)
    .select("id");
  if (!won?.length) return false;
  const { data: waitWon } = await admin
    .from("transfer_waits")
    .update({ status: "received", transfer_id: transferId })
    .eq("id", wait.id)
    .eq("status", "waiting")
    .select("id");
  if (!waitWon?.length) {
    // The wait was cancelled meanwhile: release the transfer again.
    await admin.from("incoming_transfers").update({ wait_id: null }).eq("id", transferId);
    return false;
  }
  return true;
}

// Paystack charge.success with channel "dedicated_nuban".
export async function recordIncomingTransfer(admin: Admin, data: Record<string, any>): Promise<void> {
  const customerCode: string | undefined = data.customer?.customer_code;
  const receiver: string | undefined = data.authorization?.receiver_bank_account_number;
  let orgId: string | null = null;
  if (customerCode) {
    const { data: acct } = await admin.from("transfer_accounts").select("org_id").eq("paystack_customer_code", customerCode).maybeSingle();
    orgId = acct?.org_id ?? null;
  }
  if (!orgId && receiver) {
    const { data: acct } = await admin.from("transfer_accounts").select("org_id").eq("account_number", receiver).maybeSingle();
    orgId = acct?.org_id ?? null;
  }
  if (!orgId) {
    console.error("[Inventra] dedicated_nuban transfer for unknown account:", data.reference);
    return;
  }

  const auth = data.authorization ?? {};
  const { data: row, error } = await admin
    .from("incoming_transfers")
    .insert({
      org_id: orgId,
      paystack_reference: String(data.reference),
      amount: Number(data.amount ?? 0) / 100,
      sender_name: auth.sender_name ?? null,
      sender_bank: auth.sender_bank ?? null,
      sender_account: auth.sender_bank_account_number ?? null,
      narration: auth.narration ?? null,
      received_at: data.paid_at ?? new Date().toISOString(),
    })
    .select("id, org_id, amount")
    .single();
  if (error) {
    if (error.code === "23505") return; // Paystack redelivered it
    throw userError(`incoming_transfers insert failed: ${error.message}`);
  }
  await matchTransferToWait(admin, { id: row.id, org_id: row.org_id, amount: Number(row.amount) });
}

// ---------------------------------------------------------------------------
// Pay by QR code (Paystack checkout to the shop's subaccount)

export const QR_PAYMENT_PURPOSE = "till_payment";

const CHANNEL_LABEL: Record<string, string> = {
  card: "Card",
  bank: "Bank app",
  bank_transfer: "Bank transfer",
  ussd: "USSD",
  qr: "QR (bank app)",
  mobile_money: "Mobile money",
  apple_pay: "Apple Pay",
};

// Paystack charge.success (webhook or the customer's return page) for a QR
// payment. Idempotent: the reference is unique, so only the first call
// records it. The till that asked for it gets it first; otherwise any till
// waiting for exactly this amount.
export async function recordQrPayment(admin: Admin, data: Record<string, any>): Promise<void> {
  const payCode = String(data.metadata?.pay_code ?? "");
  if (!/^[a-f0-9]{18}$/.test(payCode)) {
    console.error("[Inventra] QR payment without a valid pay code:", data.reference);
    return;
  }
  const { data: store } = await admin.from("storefronts").select("org_id").eq("pay_code", payCode).maybeSingle();
  if (!store) {
    console.error("[Inventra] QR payment for unknown pay code:", data.reference);
    return;
  }
  const c = data.customer ?? {};
  const name = [c.first_name, c.last_name].filter(Boolean).join(" ").trim();
  const email = typeof c.email === "string" && !c.email.endsWith("@royalinventra.com.ng") ? c.email : null;
  const auth = data.authorization ?? {};
  const { data: row, error } = await admin
    .from("incoming_transfers")
    .insert({
      org_id: store.org_id,
      paystack_reference: String(data.reference),
      amount: Number(data.amount ?? 0) / 100,
      channel: "qr",
      sender_name: name || auth.account_name || null,
      sender_bank: [CHANNEL_LABEL[data.channel] ?? "Online", auth.bank].filter(Boolean).join(" · "),
      payer_email: email,
      narration: "Paid by QR code",
      received_at: data.paid_at ?? new Date().toISOString(),
    })
    .select("id, org_id, amount")
    .single();
  if (error) {
    if (error.code === "23505") return; // already recorded (webhook and return page both report it)
    throw userError(`incoming_transfers insert failed: ${error.message}`);
  }
  const waitId = String(data.metadata?.wait_id ?? "");
  if (/^[0-9a-f-]{36}$/.test(waitId)) {
    const { data: wait } = await admin.from("transfer_waits").select("amount").eq("id", waitId).eq("org_id", row.org_id).maybeSingle();
    // The customer may pay a little more than the till asked: Paystack adds
    // its fee on top when the business passes charges to customers. It came
    // from this till's own code, so it's this sale's payment.
    if (wait && Number(row.amount) >= Number(wait.amount) - 0.01 && (await claimTransfer(admin, { id: waitId, org_id: row.org_id }, row.id))) return;
  }
  await matchTransferToWait(admin, { id: row.id, org_id: row.org_id, amount: Number(row.amount) });
}

// ---------------------------------------------------------------------------
// Asking Paystack ourselves (when its webhook didn't reach us)

const lastSync = new Map<string, number>();
const customerIds = new Map<string, number>();

// Looks up the business's recent transfers into its account number at
// Paystack and records any we never heard about (same as the webhook would;
// already-recorded ones are skipped). Throttled per business so the till's
// 3-second polling asks Paystack at most every `minGapMs`.
export async function syncTransfersFromPaystack(admin: Admin, orgId: string, minGapMs = 15_000): Promise<number> {
  const now = Date.now();
  if (now - (lastSync.get(orgId) ?? 0) < minGapMs) return 0;
  lastSync.set(orgId, now);
  const key = process.env.PAYSTACK_SECRET_KEY;
  if (!key) return 0;
  const { data: acct } = await admin.from("transfer_accounts").select("paystack_customer_code").eq("org_id", orgId).eq("active", true).maybeSingle();
  if (!acct) return 0;
  try {
    let customerId = customerIds.get(acct.paystack_customer_code);
    if (!customerId) {
      customerId = await getCustomerId(key, acct.paystack_customer_code);
      customerIds.set(acct.paystack_customer_code, customerId);
    }
    const txs = (await listSuccessfulTransactions(key, { customerId, fromIso: new Date(now - 3 * 86_400_000).toISOString() })).filter((t) => t.channel === "dedicated_nuban");
    if (!txs.length) return 0;
    const refs = txs.map((t) => String(t.reference));
    const { data: known } = await admin.from("incoming_transfers").select("paystack_reference").in("paystack_reference", refs);
    const have = new Set((known ?? []).map((k) => k.paystack_reference));
    let added = 0;
    for (const t of txs) {
      if (have.has(String(t.reference))) continue;
      await recordIncomingTransfer(admin, t as Record<string, any>);
      added++;
    }
    if (added) console.log(`[Inventra] Recorded ${added} transfer(s) found by asking Paystack (webhook missed) for org ${orgId}`);
    return added;
  } catch (err) {
    console.error("[Inventra] Paystack transfer check failed:", orgId, err);
    return 0;
  }
}
