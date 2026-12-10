"use server";

import crypto from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { initializeSplitTransaction, paystackKeyFor } from "@/lib/api-platform/providers/paystack-api";
import { paymentPlatformFee } from "@/lib/api-platform/plans";
import { isEmail } from "@/lib/api-platform/validate";
import { QR_PAYMENT_PURPOSE } from "@/lib/transfers";

export type StartQrPaymentResult = { ok: true; redirectUrl: string } | { ok: false; error: string };

const SITE = () => process.env.NEXT_PUBLIC_SITE_URL || "https://www.royalinventra.com.ng";
// Paystack needs an email; a walk-in customer who doesn't give one gets this
// placeholder (never shown, and filtered out when the payment is recorded).
const WALK_IN_EMAIL = "walk-in.customer@royalinventra.com.ng";

// Public (no login): a customer who scanned a shop's QR code pays by card,
// bank app, USSD or transfer. With a till request (waitId) the amount is the
// till's, not whatever the page sends. Money settles to the shop's own bank.
export async function startQrPayment(input: { code: string; amount: number; email: string; waitId?: string | null }): Promise<StartQrPaymentResult> {
  if (!/^[a-f0-9]{18}$/.test(input.code)) return { ok: false, error: "This payment code isn't valid." };
  const email = input.email.trim().toLowerCase() || WALK_IN_EMAIL;
  if (!isEmail(email)) return { ok: false, error: "That email doesn't look right. Leave it empty if you don't want a receipt." };
  const admin = createAdminClient();
  const { data: store } = await admin.from("storefronts").select("org_id, subaccount_code").eq("pay_code", input.code).maybeSingle();
  const key = paystackKeyFor("live");
  if (!store?.subaccount_code || !key) return { ok: false, error: "This business can't take payments by QR code yet. Please pay them directly." };

  let amount = Math.round(Number(input.amount) * 100) / 100;
  let waitId: string | null = null;
  if (input.waitId) {
    if (!/^[0-9a-f-]{36}$/.test(input.waitId)) return { ok: false, error: "This payment request isn't valid." };
    const { data: wait } = await admin.from("transfer_waits").select("id, amount, status").eq("id", input.waitId).eq("org_id", store.org_id).maybeSingle();
    if (!wait || wait.status !== "waiting") return { ok: false, error: "This payment request has ended. Ask the cashier to show the code again." };
    amount = Number(wait.amount);
    waitId = wait.id;
  }
  if (!(amount >= 50)) return { ok: false, error: "The smallest payment is ₦50." };
  if (amount > 10_000_000) return { ok: false, error: "That amount is too large to pay here." };

  const reference = `QR-${crypto.randomBytes(8).toString("hex").toUpperCase()}`;
  try {
    const tx = await initializeSplitTransaction(key, {
      email,
      amountKobo: Math.round(amount * 100),
      reference,
      callbackUrl: `${SITE()}/p/${input.code}?reference=${reference}`,
      subaccount: store.subaccount_code,
      platformFeeKobo: Math.round(paymentPlatformFee(amount) * 100),
      // No org_id key: the subscription webhook treats that as an app renewal.
      metadata: { purpose: QR_PAYMENT_PURPOSE, pay_code: input.code, wait_id: waitId },
    });
    return { ok: true, redirectUrl: tx.authorization_url };
  } catch (err) {
    console.error("[Inventra] QR checkout failed:", reference, err);
    return { ok: false, error: "Online payment isn't working right now. Please try again or pay by transfer." };
  }
}
