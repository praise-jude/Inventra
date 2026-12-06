// API Platform plans and metered prices. Plain constants (no server-only)
// so the in-app pricing UI, the public /developers page and the gateway all
// read one source of truth.
//
// Two revenue streams:
//   1. Monthly plans — a call quota per calendar month for every API.
//   2. A prepaid wallet (NGN) — debited per use for the APIs that cost us
//      money at an upstream provider (SMS, identity checks, shipping labels,
//      AI chatbot replies), plus a platform fee taken on every payment
//      collected through the Payments API.
//
// Prices are in naira. Revisit WALLET_PRICES against the live provider rate
// cards (Termii, Dojah, Prembly, Smile ID, Shipbubble, OpenAI) before launch — margin is the
// difference.

export type ApiPlanKey = "free" | "starter" | "growth" | "scale";
export type ApiEnvironment = "live" | "test";

export interface ApiPlan {
  key: ApiPlanKey;
  name: string;
  priceMonthly: number;
  monthlyCalls: number;
  ratePerMinute: number;
  storageBytes: number;
  support: string;
  highlight?: boolean;
}

const GB = 1024 ** 3;
const MB = 1024 ** 2;

export const API_PLANS: ApiPlan[] = [
  {
    key: "free",
    name: "Free",
    priceMonthly: 0,
    monthlyCalls: 1_000,
    ratePerMinute: 20,
    storageBytes: 100 * MB,
    support: "Community",
  },
  {
    key: "starter",
    name: "Starter",
    priceMonthly: Number(process.env.NEXT_PUBLIC_API_PRICE_STARTER ?? 9_900),
    monthlyCalls: 25_000,
    ratePerMinute: 60,
    storageBytes: 2 * GB,
    support: "Email",
  },
  {
    key: "growth",
    name: "Growth",
    priceMonthly: Number(process.env.NEXT_PUBLIC_API_PRICE_GROWTH ?? 29_900),
    monthlyCalls: 150_000,
    ratePerMinute: 240,
    storageBytes: 20 * GB,
    support: "Priority email",
    highlight: true,
  },
  {
    key: "scale",
    name: "Scale",
    priceMonthly: Number(process.env.NEXT_PUBLIC_API_PRICE_SCALE ?? 99_000),
    monthlyCalls: 1_000_000,
    ratePerMinute: 1_000,
    storageBytes: 100 * GB,
    support: "Priority + WhatsApp",
  },
];

// Sandbox (inv_test_ keys) is free on every plan, with its own quota so it
// can't be used as a free production tier.
export const SANDBOX_LIMITS = { monthlyCalls: 10_000, ratePerMinute: 60, storageBytes: 50 * MB };

export function apiPlanByKey(key: string | null | undefined): ApiPlan {
  return API_PLANS.find((p) => p.key === key) ?? API_PLANS[0];
}

// Per-use wallet prices (naira). Keys are referenced by services via
// ctx.charge(); docs and the pricing page render this table directly.
export const WALLET_PRICES = {
  sms_segment: 6,
  email: 2,
  otp_sms: 8,
  otp_email: 3,
  otp_voice: 25,
  kyc_nin: 150,
  kyc_bvn: 120,
  kyc_phone: 100,
  kyc_cac: 250,
  kyc_bank_account: 30,
  kyc_face: 200,
  kyc_document: 300,
  kyc_international: 500,
  chatbot_message: 40,
  shipping_label_fee: 250,
  bill_service_fee: 100,
  whatsapp_message: 3,
  push_device: 0.5,
  maps_request: 1,
  media_upload: 2,
  ai_task: 15,
} as const;
export type WalletPriceKey = keyof typeof WALLET_PRICES;

export const WALLET_PRICE_LABELS: Record<WalletPriceKey, string> = {
  sms_segment: "SMS (per 160-character page, per recipient)",
  email: "Transactional email (per recipient)",
  otp_sms: "OTP via SMS",
  otp_email: "OTP via email",
  otp_voice: "OTP via voice call",
  kyc_nin: "NIN lookup",
  kyc_bvn: "BVN validation",
  kyc_phone: "Phone number lookup",
  kyc_cac: "CAC business lookup",
  kyc_bank_account: "Bank account name check",
  kyc_face: "Face match",
  kyc_document: "ID document check",
  kyc_international: "International ID check",
  chatbot_message: "AI chatbot reply",
  shipping_label_fee: "Shipping label (added to the courier rate)",
  bill_service_fee: "Electricity or cable TV payment (added to the amount paid)",
  whatsapp_message: "WhatsApp message (Meta's own charges are billed to your account)",
  push_device: "Push notification (per device)",
  maps_request: "Maps request (Google's own charges are billed to your account)",
  media_upload: "Image upload",
  ai_task: "AI business task",
};

// Payments API: Inventra's cut of each successful collection, settled
// automatically by Paystack's split (transaction_charge on the subaccount).
export const PAYMENT_FEE = {
  percent: Number(process.env.NEXT_PUBLIC_API_PAYMENT_FEE_PERCENT ?? 0.5),
  capNaira: Number(process.env.NEXT_PUBLIC_API_PAYMENT_FEE_CAP ?? 1_000),
};

export function paymentPlatformFee(amountNaira: number): number {
  const fee = (amountNaira * PAYMENT_FEE.percent) / 100;
  return Math.min(PAYMENT_FEE.capNaira, Math.round(fee * 100) / 100);
}

export const WALLET_TOPUP_PRESETS = [2_000, 5_000, 10_000, 25_000, 50_000, 100_000];
export const WALLET_TOPUP_MIN = 1_000;
export const WALLET_TOPUP_MAX = 5_000_000;
