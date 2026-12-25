import { after, NextRequest, NextResponse } from "next/server";
import { verifyWebhookSignature, refundTransaction, createSubscription, disableSubscription } from "@/lib/paystack";
import { createAdminClient } from "@/lib/supabase/admin";
import { planByKey } from "@/lib/billing-plans";
import { sendPremiumActivatedEmail, sendSubscriptionCancelledEmail, sendPaymentMethodUpdatedEmail } from "@/lib/email";
import { addInterval, recordSuccessfulCharge, recordFailedCharge, resolveOrgIdFromWebhookData } from "@/lib/billing-engine";
import { handleApiPlatformWebhook } from "@/lib/api-platform/billing";
import { QR_PAYMENT_PURPOSE, recordIncomingTransfer, recordQrPayment } from "@/lib/transfers";
import { applyDebtPayment, DEBT_PAYMENT_PURPOSE } from "@/lib/debt-reminders";

// Paystack signs every webhook with HMAC-SHA512 of the raw body — this is
// the only thing that authorizes a state change here. Client-side payment
// responses (the browser redirect back from checkout) are never trusted on
// their own; they only trigger a read-only verification call for fast UI
// feedback while this webhook is the actual source of truth.
const EVENTS = "paystack_webhook_events";
// A delivery still "in progress" after this long is treated as stuck, and a
// redelivery may take it over.
const STALE_MS = 10 * 60_000;
const IN_PROGRESS = "in progress since ";

// What we keep of each notice: enough to trace a payment, nothing more. No
// card details, authorization code (it can charge the card again) or
// customer contact details.
function slimPayload(event: string, data: Record<string, any>) {
  const m = data.metadata ?? {};
  return {
    event,
    data: {
      reference: data.reference ?? null,
      status: data.status ?? null,
      amount: data.amount ?? null,
      currency: data.currency ?? null,
      channel: data.channel ?? null,
      paid_at: data.paid_at ?? null,
      gateway_response: data.gateway_response ?? null,
      subaccount: data.subaccount?.subaccount_code ?? null,
      plan: data.plan?.plan_code ?? null,
      subscription_code: data.subscription_code ?? data.subscription?.subscription_code ?? null,
      metadata: { purpose: m.purpose ?? null, org_id: m.org_id ?? null, plan_key: m.plan_key ?? null, mode: m.mode ?? null },
    },
  };
}

type Claim = { id: string } | { duplicate: "processed" | "in progress" } | { failed: string };

// Records the notice before any work is done. The (event, reference) pair is
// unique, so only one delivery of the same payment can do the work. A later
// redelivery takes over only if the earlier attempt failed or got stuck.
async function claimEvent(admin: ReturnType<typeof createAdminClient>, event: string, reference: string | null, orgId: string | null, payload: object): Promise<Claim> {
  const { data: row, error } = await admin.from(EVENTS).insert({ event_type: event, reference, org_id: orgId, payload }).select("id").single();
  if (row) return { id: row.id };
  if (error?.code !== "23505" || !reference) return { failed: error?.message ?? "could not record the notice" };

  const { data: ex } = await admin.from(EVENTS).select("id, processed_at, processing_error, created_at").eq("event_type", event).eq("reference", reference).maybeSingle();
  if (!ex) return { failed: "notice recorded but not found" };
  if (ex.processed_at) return { duplicate: "processed" };
  const err: string | null = ex.processing_error;
  const since = err == null ? Date.parse(ex.created_at) : err.startsWith(IN_PROGRESS) ? Date.parse(err.slice(IN_PROGRESS.length)) : null;
  if (since != null && Date.now() - since < STALE_MS) return { duplicate: "in progress" };

  // Take it over, but only if nobody else just did (compare-and-set on the
  // processing_error value we read).
  let take = admin.from(EVENTS).update({ processing_error: IN_PROGRESS + new Date().toISOString() }).eq("id", ex.id).is("processed_at", null);
  take = err == null ? take.is("processing_error", null) : take.eq("processing_error", err);
  const { data: taken } = await take.select("id").maybeSingle();
  return taken ? { id: taken.id } : { duplicate: "in progress" };
}

async function processEvent(admin: ReturnType<typeof createAdminClient>, event: string, data: Record<string, any>, logId: string) {
  const ref = data.reference ?? "-";
  try {
    switch (event) {
      case "charge.success":
        await handleChargeSuccess(admin, data);
        break;
      case "charge.failed":
      case "invoice.payment_failed":
        await handleChargeFailed(admin, data);
        break;
      case "subscription.disable":
        await handleSubscriptionDisable(admin, data);
        break;
      case "subscription.not_renew":
        await handleSubscriptionNotRenew(admin, data);
        break;
      default:
        break; // logged above, no state change needed
    }
    await admin.from(EVENTS).update({ processed_at: new Date().toISOString(), processing_error: null }).eq("id", logId);
    console.log(`[Inventra] Paystack webhook done: ${event} ref=${ref} result=ok`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[Inventra] Paystack webhook done: ${event} ref=${ref} result=failed: ${message}`);
    await admin.from(EVENTS).update({ processing_error: message.slice(0, 500) }).eq("id", logId);
  }
}

// Paystack signs every webhook with HMAC-SHA512 of the raw body — this is
// the only thing that authorizes a state change here. Client-side payment
// responses (the browser redirect back from checkout) are never trusted on
// their own; they only trigger a read-only verification call for fast UI
// feedback while this webhook is the actual source of truth.
//
// The notice is recorded (and claimed) first, Paystack gets its 200 straight
// away, and the work runs just after the response (after()), so a slow email
// or Paystack call never makes Paystack think the delivery failed.
export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const signature = req.headers.get("x-paystack-signature");
  if (!verifyWebhookSignature(rawBody, signature)) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  let body: { event: string; data: Record<string, any> };
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const event = body.event;
  const data = body.data ?? {};
  // One line per notice (no customer details), so a missing payment can be
  // traced: did Paystack tell us, and what kind of payment was it?
  console.log(`[Inventra] Paystack webhook: ${event} channel=${data.channel ?? "-"} ref=${data.reference ?? "-"} purpose=${data.metadata?.purpose ?? "-"}`);
  const admin = createAdminClient();
  const reference: string | null = data.reference ?? data.subscription_code ?? null;
  const metadataOrgId: string | null = data.metadata?.org_id ?? null;

  const claim = await claimEvent(admin, event, reference, metadataOrgId, slimPayload(event, data));
  if ("failed" in claim) {
    // Nothing was done; a non-2xx makes Paystack deliver it again later.
    console.error(`[Inventra] Paystack webhook done: ${event} ref=${reference ?? "-"} result=not recorded: ${claim.failed}`);
    return NextResponse.json({ error: "Try again" }, { status: 500 });
  }
  if ("duplicate" in claim) {
    console.log(`[Inventra] Paystack webhook done: ${event} ref=${reference ?? "-"} result=duplicate (${claim.duplicate})`);
    return NextResponse.json({ received: true, duplicate: true });
  }

  after(() => processEvent(admin, event, data, claim.id));
  return NextResponse.json({ received: true });
}

async function handleChargeSuccess(admin: ReturnType<typeof createAdminClient>, data: Record<string, any>) {
  // Every Inventra payment is started in naira. Anything else is never
  // recorded as paid (the notice keeps the reason, for a person to look at).
  if (String(data.currency ?? "").toUpperCase() !== "NGN") {
    throw new Error(`currency is ${data.currency ?? "missing"}, not NGN — nothing recorded`);
  }

  // A customer's bank transfer into a shop's dedicated account number. Must
  // come first: it is never a subscription payment.
  if (data.channel === "dedicated_nuban") {
    await recordIncomingTransfer(admin, data);
    return;
  }

  // A customer paying a shop by scanning its QR code (till or counter).
  if (data.metadata?.purpose === QR_PAYMENT_PURPOSE) {
    await recordQrPayment(admin, data);
    return;
  }

  // A customer paying what they owe a shop (payment link in a reminder).
  if (data.metadata?.purpose === DEBT_PAYMENT_PURPOSE) {
    await applyDebtPayment(admin, String(data.reference), Number(data.amount));
    return;
  }

  // API Platform payments (plans, wallet top-ups, merchant collections) must
  // never reach the subscription branches below — resolveOrgIdFromWebhookData
  // would book them as Inventra app renewals.
  if (await handleApiPlatformWebhook(admin, "charge.success", data)) return;

  if (data.metadata?.purpose === "card_verification") {
    const orgId: string | null = data.metadata?.org_id ?? null;
    if (!orgId) return;

    // Net cost to the customer is ₦0 — refund the verification charge now
    // that the card is tokenized, regardless of which branch below runs.
    await refundTransaction(data.reference).catch((err) =>
      console.error("[Inventra] Failed to refund card-verification charge:", err),
    );

    if (data.metadata?.mode === "update") {
      await handleCardUpdate(admin, orgId, data);
    } else {
      await handleInitialCardVerification(admin, orgId, data);
    }
    return;
  }

  // Recurring/renewal charge — either Paystack's own subscription scheduler
  // firing automatically, or our own charge_authorization call (reactivation).
  const orgId = await resolveOrgIdFromWebhookData(admin, data);
  if (!orgId) return;
  // The renewal must be the price of the plan this business is on (what was
  // agreed when it subscribed, or the plan's current price).
  const { data: sub } = await admin.from("subscriptions").select("plan_key, amount").eq("org_id", orgId).maybeSingle();
  const paidNaira = Number(data.amount ?? 0) / 100;
  const expected = [Number(sub?.amount), planByKey(sub?.plan_key ?? "")?.price].filter((n): n is number => Number.isFinite(n) && Number(n) > 0);
  if (!expected.some((n) => Math.abs(n - paidNaira) < 0.005)) {
    throw new Error(`renewal amount mismatch: paid ${paidNaira}, plan is ${expected.join(" or ") || "unknown"} — not marked paid`);
  }
  await recordSuccessfulCharge(admin, orgId, {
    amountNaira: data.amount ? data.amount / 100 : 0,
    paystackReference: data.reference,
    customerEmail: data.customer?.email ?? null,
  });
}

// First-ever card verification for a Free-tier org upgrading to Premium.
// Phase F retired the 6-day trial — Premium activates immediately (the
// prompt's "Unlock Premium features immediately" requirement) and the real
// Paystack subscription is created to start now, not deferred. That
// subscription's own first charge fires its own separate charge.success
// webhook shortly after (handled by the generic recurring-charge branch in
// handleChargeSuccess below via recordSuccessfulCharge, which is what
// actually creates the paid invoice row) — this handler's job is just to
// get the org into 'active'/the chosen plan and the subscription created,
// using the SAME authorization that was just verified.
async function handleInitialCardVerification(admin: ReturnType<typeof createAdminClient>, orgId: string, data: Record<string, any>) {
  const planKey = (data.metadata?.plan_key as string) ?? "monthly";
  const plan = planByKey(planKey);
  const auth = data.authorization ?? {};
  const customerCode = data.customer?.customer_code ?? data.metadata?.customer_code;

  const now = new Date();
  const periodEnd = addInterval(now, plan?.interval ?? "monthly");

  let subscriptionCode: string | null = null;
  let emailToken: string | null = null;
  if (plan && customerCode && auth.authorization_code) {
    const planCode = plan.interval === "yearly" ? process.env.PAYSTACK_PLAN_CODE_YEARLY : process.env.PAYSTACK_PLAN_CODE_MONTHLY;
    if (planCode) {
      const created = await createSubscription({
        customerCode,
        planCode,
        authorizationCode: auth.authorization_code,
        startDate: now,
      }).catch((err) => {
        console.error("[Inventra] Failed to create Paystack subscription after card verification:", err);
        return null;
      });
      if (created) {
        subscriptionCode = created.subscription_code;
        emailToken = created.email_token;
      }
    }
  }

  await admin
    .from("subscriptions")
    .update({
      status: "active",
      plan_key: planKey,
      billing_interval: plan?.interval ?? null,
      amount: plan?.price ?? null,
      currency: "NGN",
      current_period_start: now.toISOString(),
      current_period_end: periodEnd.toISOString(),
      cancel_at_period_end: false,
      paystack_customer_code: customerCode ?? undefined,
      paystack_subscription_code: subscriptionCode,
      paystack_email_token: emailToken,
      authorization_code: auth.authorization_code ?? null,
      card_brand: auth.card_type ?? null,
      card_last4: auth.last4 ?? null,
      card_exp_month: auth.exp_month ?? null,
      card_exp_year: auth.exp_year ?? null,
      card_bank: auth.bank ?? null,
    })
    .eq("org_id", orgId);

  const email = data.customer?.email;
  if (email) await sendPremiumActivatedEmail({ to: email, orgName: "there", periodEndsAt: periodEnd.toISOString() });
}

// Card swapped on an already-running trial/subscription — must NOT reset
// trial dates or billing status. Re-points the Paystack subscription (no
// direct "swap authorization" endpoint exists) at the same next-charge date
// so timing is unaffected, only the card on file changes.
async function handleCardUpdate(admin: ReturnType<typeof createAdminClient>, orgId: string, data: Record<string, any>) {
  const auth = data.authorization ?? {};
  const customerCode = data.customer?.customer_code ?? data.metadata?.customer_code;
  if (!auth.authorization_code) return;

  const { data: subscription } = await admin.from("subscriptions").select("*").eq("org_id", orgId).single();
  if (!subscription) return;

  // A card re-add can also carry a plan change (BillingClient routes "choose
  // a plan while no card is on file" through this same add-card flow) — use
  // the requested plan if one was sent, falling back to the existing plan.
  const requestedPlanKey = (data.metadata?.plan_key as string) ?? subscription.plan_key;
  const requestedPlan = planByKey(requestedPlanKey) ?? planByKey(subscription.plan_key);
  const billingInterval = requestedPlan?.interval ?? subscription.billing_interval;

  let subscriptionCode = subscription.paystack_subscription_code;
  let emailToken = subscription.paystack_email_token;
  const nextChargeAt = subscription.status === "trialing" ? subscription.trial_ends_at : subscription.current_period_end;
  const planCode = billingInterval === "yearly" ? process.env.PAYSTACK_PLAN_CODE_YEARLY : process.env.PAYSTACK_PLAN_CODE_MONTHLY;

  if (subscriptionCode && emailToken) {
    await disableSubscription({ code: subscriptionCode, token: emailToken }).catch(() => {});
  }
  if (planCode && customerCode) {
    const created = await createSubscription({
      customerCode,
      planCode,
      authorizationCode: auth.authorization_code,
      startDate: nextChargeAt ? new Date(nextChargeAt) : new Date(),
    }).catch((err) => {
      console.error("[Inventra] Failed to re-create Paystack subscription after card update:", err);
      return null;
    });
    if (created) {
      subscriptionCode = created.subscription_code;
      emailToken = created.email_token;
    }
  }

  await admin
    .from("subscriptions")
    .update({
      plan_key: requestedPlanKey,
      billing_interval: billingInterval,
      amount: requestedPlan?.price ?? subscription.amount,
      paystack_customer_code: customerCode ?? subscription.paystack_customer_code,
      paystack_subscription_code: subscriptionCode,
      paystack_email_token: emailToken,
      paystack_plan_code: planCode ?? subscription.paystack_plan_code,
      authorization_code: auth.authorization_code,
      card_brand: auth.card_type ?? null,
      card_last4: auth.last4 ?? null,
      card_exp_month: auth.exp_month ?? null,
      card_exp_year: auth.exp_year ?? null,
      card_bank: auth.bank ?? null,
    })
    .eq("org_id", orgId);

  const email = data.customer?.email;
  if (email && auth.card_type && auth.last4) {
    await sendPaymentMethodUpdatedEmail({ to: email, orgName: "there", cardBrand: auth.card_type, last4: auth.last4 });
  }
}

async function handleChargeFailed(admin: ReturnType<typeof createAdminClient>, data: Record<string, any>) {
  if (await handleApiPlatformWebhook(admin, "charge.failed", data)) return;
  const orgId = await resolveOrgIdFromWebhookData(admin, data);
  if (!orgId) return;
  await recordFailedCharge(admin, orgId, {
    amountNaira: data.amount ? data.amount / 100 : 0,
    paystackReference: data.reference ?? null,
    failureReason: data.gateway_response ?? "Payment failed",
    customerEmail: data.customer?.email ?? null,
  });
}

async function handleSubscriptionDisable(admin: ReturnType<typeof createAdminClient>, data: Record<string, any>) {
  const orgId = await resolveOrgIdFromWebhookData(admin, data);
  if (!orgId) return;
  const { data: subscription } = await admin.from("subscriptions").select("status, cancelled_at").eq("org_id", orgId).single();
  if (!subscription || subscription.status === "cancelled") return;

  const now = new Date().toISOString();
  await admin.from("subscriptions").update({ status: "cancelled", cancelled_at: subscription.cancelled_at ?? now }).eq("org_id", orgId);

  const email = data.customer?.email;
  if (email) await sendSubscriptionCancelledEmail({ to: email, orgName: "there", accessUntil: now });
}

async function handleSubscriptionNotRenew(admin: ReturnType<typeof createAdminClient>, data: Record<string, any>) {
  const orgId = await resolveOrgIdFromWebhookData(admin, data);
  if (!orgId) return;
  await admin.from("subscriptions").update({ cancel_at_period_end: true }).eq("org_id", orgId);
}
