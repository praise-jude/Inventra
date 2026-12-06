"use server";

import { revalidatePath } from "next/cache";
import { requireAdminProfile } from "@/lib/queries/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { siteUrl } from "@/lib/site-url";
import { logAudit } from "@/lib/actions/audit";
import { startCheckout, verifyAndApply } from "@/lib/api-platform/billing";
import { API_PLANS, WALLET_TOPUP_MAX, WALLET_TOPUP_MIN, type ApiPlanKey } from "@/lib/api-platform/plans";
import { isFeatureEnabled } from "@/lib/feature-flags-server";
import { userError } from "@/lib/user-error";

async function requireBillingOpen() {
  if (!(await isFeatureEnabled("api_billing")) || !(await isFeatureEnabled("api_platform"))) {
    throw userError("API plan purchases are paused right now. Please try again later.");
  }
}

// Developers area actions — owner/admin only (requireAdminProfile), same
// tier that manages API keys.

export async function startApiPlanCheckout(planKey: ApiPlanKey): Promise<{ url: string }> {
  const { profile, org } = await requireAdminProfile();
  await requireBillingOpen();
  const plan = API_PLANS.find((p) => p.key === planKey);
  if (!plan || plan.priceMonthly <= 0) throw userError("Choose a paid plan.");
  const url = await startCheckout({
    orgId: org.id,
    userId: profile.id,
    email: profile.email,
    kind: "plan",
    planKey,
    callbackUrl: `${await siteUrl()}/developers/billing/callback`,
  });
  return { url };
}

export async function startWalletTopup(amount: number): Promise<{ url: string }> {
  const { profile, org } = await requireAdminProfile();
  await requireBillingOpen();
  const naira = Math.round(Number(amount));
  if (!Number.isFinite(naira) || naira < WALLET_TOPUP_MIN || naira > WALLET_TOPUP_MAX) {
    throw userError(`Top up between ₦${WALLET_TOPUP_MIN.toLocaleString()} and ₦${WALLET_TOPUP_MAX.toLocaleString()}.`);
  }
  const url = await startCheckout({
    orgId: org.id,
    userId: profile.id,
    email: profile.email,
    kind: "topup",
    amount: naira,
    callbackUrl: `${await siteUrl()}/developers/billing/callback`,
  });
  return { url };
}

export async function setApiAutoRenew(autoRenew: boolean): Promise<void> {
  const { profile, org } = await requireAdminProfile();
  const admin = createAdminClient();
  const { error } = await admin.from("api_accounts").upsert({ org_id: org.id, auto_renew: autoRenew, updated_at: new Date().toISOString() });
  if (error) throw userError("Could not update auto-renew.");
  await logAudit({
    orgId: org.id,
    actorId: profile.id,
    actorName: `${profile.first_name} ${profile.last_name}`,
    actorRole: profile.role,
    action: autoRenew ? "api_plan.auto_renew_on" : "api_plan.auto_renew_off",
    module: "Settings",
    entityType: "api_account",
    entityId: org.id,
    entityLabel: "API plan",
  });
  revalidatePath("/developers/billing");
}

export async function verifyApiPayment(reference: string) {
  const { org } = await requireAdminProfile();
  if (!/^api(pl|tu)_[0-9a-f]{20}$/.test(reference)) return { status: "unknown" as const };
  const result = await verifyAndApply(reference, org.id);
  revalidatePath("/developers");
  return result;
}
