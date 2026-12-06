"use server";

import crypto from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { initializeSplitTransaction, paystackKeyFor } from "@/lib/api-platform/providers/paystack-api";
import { paymentPlatformFee } from "@/lib/api-platform/plans";
import { isEmail } from "@/lib/api-platform/validate";
import { DEBT_PAYMENT_PURPOSE, payLink } from "@/lib/debt-reminders";

export type StartDebtPaymentResult = { ok: true; redirectUrl: string } | { ok: false; error: string };

// Public (no login): the customer pays all or part of what they owe. The
// amount is checked against the live balance; money settles to the shop's
// own bank through its Paystack subaccount.
export async function startDebtPayment(input: { token: string; amount: number; email: string }): Promise<StartDebtPaymentResult> {
  if (!/^[a-f0-9]{36}$/.test(input.token)) return { ok: false, error: "This payment link isn't valid." };
  const email = input.email.trim().toLowerCase();
  if (!isEmail(email)) return { ok: false, error: "Enter a valid email for your receipt." };
  const admin = createAdminClient();
  const { data: debtor } = await admin.from("debtors").select("id, org_id, amount_owed, status").eq("pay_token", input.token).maybeSingle();
  if (!debtor || Number(debtor.amount_owed) <= 0 || debtor.status === "cancelled") return { ok: false, error: "There's nothing to pay on this link." };
  const owed = Number(debtor.amount_owed);
  const amount = Math.round(Number(input.amount) * 100) / 100;
  if (!(amount >= 100) && amount !== owed) return { ok: false, error: "The smallest payment is ₦100." };
  if (amount > owed) return { ok: false, error: "That's more than you owe." };

  const { data: store } = await admin.from("storefronts").select("subaccount_code").eq("org_id", debtor.org_id).maybeSingle();
  const key = paystackKeyFor("live");
  if (!store?.subaccount_code || !key) return { ok: false, error: "This business can't take online payments yet. Please pay them directly." };

  const reference = `DEBT-${crypto.randomBytes(8).toString("hex").toUpperCase()}`;
  const { error } = await admin.from("debt_online_payments").insert({ reference, org_id: debtor.org_id, debtor_id: debtor.id, amount, payer_email: email });
  if (error) return { ok: false, error: "Could not start the payment. Please try again." };
  try {
    const tx = await initializeSplitTransaction(key, {
      email,
      amountKobo: Math.round(amount * 100),
      reference,
      callbackUrl: `${payLink(input.token)}?reference=${reference}`,
      subaccount: store.subaccount_code,
      platformFeeKobo: Math.round(paymentPlatformFee(amount) * 100),
      // No org_id key: the subscription webhook treats that as an app renewal.
      metadata: { purpose: DEBT_PAYMENT_PURPOSE, debtor_id: debtor.id },
    });
    return { ok: true, redirectUrl: tx.authorization_url };
  } catch (err) {
    console.error("[Inventra] debt checkout failed:", reference, err);
    return { ok: false, error: "Online payment isn't working right now. Please try again." };
  }
}
