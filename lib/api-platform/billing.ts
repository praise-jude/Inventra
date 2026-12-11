import "server-only";
import crypto from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { chargeAuthorization, initializeTransaction, verifyTransaction } from "@/lib/paystack";
import { apiPlanByKey, type ApiPlanKey } from "@/lib/api-platform/plans";
import { notifyShopOrderPaid } from "@/lib/shop-notify";
import { MERCHANT_PAYMENT_PURPOSE } from "@/lib/api-platform/services/payments";

type AdminClient = ReturnType<typeof createAdminClient>;

// Paystack metadata.purpose values owned by the API Platform. The shared
// Paystack webhook routes these here *before* its subscription handling,
// which would otherwise treat any payment with an org as an app renewal.
export const API_PLAN_PURPOSE = "api_plan";
export const API_TOPUP_PURPOSE = "api_topup";
export const API_RENEWAL_PURPOSE = "api_renewal";
export const SHOP_ORDER_PURPOSE = "shop_order";
const API_PURPOSES = new Set([API_PLAN_PURPOSE, API_TOPUP_PURPOSE, API_RENEWAL_PURPOSE]);

const GRACE_FAILED_RENEWALS = 3;

function addMonth(d: Date): Date {
  const out = new Date(d);
  out.setUTCMonth(out.getUTCMonth() + 1);
  return out;
}

export async function startCheckout(input: {
  orgId: string;
  userId: string;
  email: string;
  kind: "plan" | "topup";
  planKey?: ApiPlanKey;
  amount?: number;
  callbackUrl: string;
}): Promise<string> {
  const admin = createAdminClient();
  const plan = input.kind === "plan" ? apiPlanByKey(input.planKey) : null;
  if (input.kind === "plan" && (!plan || plan.priceMonthly <= 0)) throw new Error("Choose a paid plan.");
  const amount = plan ? plan.priceMonthly : input.amount!;
  const reference = `api${input.kind === "plan" ? "pl" : "tu"}_${crypto.randomBytes(10).toString("hex")}`;

  const { error } = await admin.from("api_payments").insert({
    reference,
    org_id: input.orgId,
    kind: input.kind,
    plan_key: plan?.key ?? null,
    amount,
    created_by: input.userId,
  });
  if (error) throw new Error("Could not start checkout.");

  const { authorization_url } = await initializeTransaction({
    email: input.email,
    amountNaira: amount,
    reference,
    callbackUrl: `${input.callbackUrl}?reference=${reference}`,
    metadata: { purpose: input.kind === "plan" ? API_PLAN_PURPOSE : API_TOPUP_PURPOSE, api_org: input.orgId, plan_key: plan?.key ?? null },
  });
  return authorization_url;
}

// Idempotent: the pending → success flip on api_payments is the lock, so the
// webhook and the browser callback can both call this safely.
export async function applySuccessfulPayment(
  admin: AdminClient,
  reference: string,
  paid: { amountKobo: number; authorization?: Record<string, any> | null; email?: string | null },
): Promise<"applied" | "duplicate" | "unknown" | "amount_mismatch"> {
  const { data: payment } = await admin.from("api_payments").select("*").eq("reference", reference).maybeSingle();
  if (!payment) return "unknown";
  if (payment.status === "success") return "duplicate";
  if (Math.round(Number(payment.amount) * 100) !== paid.amountKobo) {
    console.error("[Inventra] API payment amount mismatch", reference, payment.amount, paid.amountKobo);
    return "amount_mismatch";
  }
  const { data: claimed } = await admin
    .from("api_payments")
    .update({ status: "success", paid_at: new Date().toISOString() })
    .eq("reference", reference)
    .eq("status", "pending")
    .select("reference")
    .maybeSingle();
  if (!claimed) return "duplicate";

  if (payment.kind === "topup") {
    await admin.rpc("api_wallet_credit", {
      p_org_id: payment.org_id,
      p_amount: Number(payment.amount),
      p_kind: "topup",
      p_description: "Wallet top-up",
      p_reference: `topup:${reference}`,
    });
    return "applied";
  }

  // Plan purchase or renewal: extend from the current end if the same plan
  // is still running (renewals, early re-purchase), otherwise start today.
  const { data: account } = await admin.from("api_accounts").select("*").eq("org_id", payment.org_id).maybeSingle();
  const now = new Date();
  const currentEnd = account?.current_period_end ? new Date(account.current_period_end) : null;
  const continuing = account?.plan_key === payment.plan_key && currentEnd && currentEnd > now;
  const start = continuing ? currentEnd! : now;
  const auth = paid.authorization;
  const reusable = auth?.reusable && auth.authorization_code;
  await admin.from("api_accounts").upsert({
    org_id: payment.org_id,
    plan_key: payment.plan_key,
    status: "active",
    current_period_start: continuing ? account!.current_period_start : now.toISOString(),
    current_period_end: addMonth(start).toISOString(),
    failed_renewals: 0,
    ...(reusable
      ? { authorization_code: auth.authorization_code, card_brand: auth.card_type ?? auth.brand ?? null, card_last4: auth.last4 ?? null }
      : {}),
    ...(paid.email ? { billing_email: paid.email } : {}),
    updated_at: now.toISOString(),
  });
  return "applied";
}

export async function markPaymentFailed(admin: AdminClient, reference: string) {
  await admin.from("api_payments").update({ status: "failed" }).eq("reference", reference).eq("status", "pending");
}

// Called from the browser return URL for instant feedback. Verifies with
// Paystack directly, so it never trusts the redirect itself.
export async function verifyAndApply(reference: string, orgId: string) {
  const admin = createAdminClient();
  const { data: payment } = await admin.from("api_payments").select("org_id, status, kind").eq("reference", reference).maybeSingle();
  if (!payment || payment.org_id !== orgId) return { status: "unknown" as const };
  if (payment.status !== "pending") return { status: payment.status as "success" | "failed", kind: payment.kind };
  const v = await verifyTransaction(reference);
  if (v.status === "success") {
    await applySuccessfulPayment(admin, reference, { amountKobo: v.amount, authorization: v.authorization as unknown as Record<string, any>, email: v.customer?.email });
    return { status: "success" as const, kind: payment.kind };
  }
  if (v.status === "failed" || v.status === "abandoned") {
    await markPaymentFailed(admin, reference);
    return { status: "failed" as const, kind: payment.kind };
  }
  return { status: "pending" as const, kind: payment.kind };
}

// Applies a confirmed online payment to a shop order. Idempotent (the RPC
// locks the row), and refuses an amount that doesn't match the order.
export async function applyShopPayment(admin: AdminClient, reference: string, amountKobo: number) {
  const { data: order } = await admin.from("shop_orders").select("id, total, status").eq("reference", reference).maybeSingle();
  if (!order) return;
  if (Math.round(Number(order.total) * 100) !== amountKobo) {
    console.error("[Inventra] shop order amount mismatch", reference);
    return;
  }
  const { error } = await admin.rpc("apply_shop_order", { p_order_id: order.id, p_payment_method: "card" });
  if (error) throw error;
  // The webhook and the customer coming back to the page both land here: only the first one sends the messages.
  if (order.status !== "paid" && order.status !== "fulfilled") await notifyShopOrderPaid(admin, order.id);
}

// Hook for app/api/webhooks/paystack — returns true when the event belonged
// to the API Platform (and was handled), false to fall through.
export async function handleApiPlatformWebhook(admin: AdminClient, event: string, data: Record<string, any>): Promise<boolean> {
  const purpose = data.metadata?.purpose;
  if (purpose === SHOP_ORDER_PURPOSE) {
    if (event === "charge.success") await applyShopPayment(admin, data.reference, data.amount);
    return true;
  }
  if (purpose === MERCHANT_PAYMENT_PURPOSE) {
    const status = event === "charge.success" ? "success" : "failed";
    const { data: txn } = await admin.from("api_payment_transactions").select("id, amount, status").eq("reference", data.reference).maybeSingle();
    if (txn && txn.status === "pending") {
      if (status === "success" && Math.round(Number(txn.amount) * 100) !== data.amount) {
        console.error("[Inventra] merchant payment amount mismatch", data.reference);
        return true;
      }
      await admin
        .from("api_payment_transactions")
        .update({ status, channel: data.channel ?? null, paid_at: status === "success" ? (data.paid_at ?? new Date().toISOString()) : null })
        .eq("id", txn.id)
        .eq("status", "pending");
    }
    return true;
  }
  if (!API_PURPOSES.has(purpose)) return false;
  if (event === "charge.success") {
    await applySuccessfulPayment(admin, data.reference, { amountKobo: data.amount, authorization: data.authorization, email: data.customer?.email });
  } else {
    await markPaymentFailed(admin, data.reference);
  }
  return true;
}

// Daily: renew paid plans that have reached their period end using the
// saved card; after GRACE_FAILED_RENEWALS consecutive failures the account
// drops to Free (the gateway already applies Free limits once a period
// lapses, so access degrades rather than stops).
export async function renewDueAccounts(admin: AdminClient) {
  const now = new Date();
  const result = { renewed: 0, failed: 0, downgraded: 0, errors: [] as string[] };
  const { data: due } = await admin
    .from("api_accounts")
    .select("*")
    .neq("plan_key", "free")
    .lte("current_period_end", now.toISOString())
    .is("suspended_at", null);
  for (const acct of due ?? []) {
    try {
      const plan = apiPlanByKey(acct.plan_key);
      if (!acct.auto_renew || !acct.authorization_code || !acct.billing_email) {
        await admin.from("api_accounts").update({ plan_key: "free", status: "active", updated_at: now.toISOString() }).eq("org_id", acct.org_id);
        result.downgraded++;
        continue;
      }
      const reference = `apirn_${acct.org_id.slice(0, 8)}_${now.toISOString().slice(0, 10).replace(/-/g, "")}`;
      const { error: insErr } = await admin.from("api_payments").insert({ reference, org_id: acct.org_id, kind: "renewal", plan_key: plan.key, amount: plan.priceMonthly });
      if (insErr) continue; // already attempted today
      const charge = await chargeAuthorization({
        authorizationCode: acct.authorization_code,
        email: acct.billing_email,
        amountNaira: plan.priceMonthly,
        reference,
        metadata: { purpose: API_RENEWAL_PURPOSE, api_org: acct.org_id, plan_key: plan.key },
      });
      if (charge.status === "success") {
        await applySuccessfulPayment(admin, reference, { amountKobo: charge.amount, email: acct.billing_email });
        result.renewed++;
      } else {
        await markPaymentFailed(admin, reference);
        const failures = acct.failed_renewals + 1;
        await admin
          .from("api_accounts")
          .update(failures >= GRACE_FAILED_RENEWALS ? { plan_key: "free", status: "active", failed_renewals: 0 } : { status: "past_due", failed_renewals: failures })
          .eq("org_id", acct.org_id);
        if (failures >= GRACE_FAILED_RENEWALS) result.downgraded++;
        else result.failed++;
      }
    } catch (err) {
      result.errors.push(`${acct.org_id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return result;
}
