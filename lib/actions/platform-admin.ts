"use server";

import { revalidatePath } from "next/cache";
import { requirePlatformAdmin } from "@/lib/queries/session";
import { createAdminClient } from "@/lib/supabase/admin";

// Independently re-checks authorization rather than trusting that only the
// gated /admin page could have called this — same defense-in-depth pattern
// as lib/actions/billing.ts's requireAdminContext().
export async function suspendOrgSubscription(orgId: string): Promise<void> {
  await requirePlatformAdmin();
  const admin = createAdminClient();
  const { error } = await admin.from("subscriptions").update({ status: "suspended" }).eq("org_id", orgId);
  if (error) throw error;
  revalidatePath("/admin");
}

export async function reactivateOrgSubscription(orgId: string): Promise<void> {
  await requirePlatformAdmin();
  const admin = createAdminClient();
  const { error } = await admin
    .from("subscriptions")
    .update({ status: "active", cancel_at_period_end: false, cancelled_at: null })
    .eq("org_id", orgId);
  if (error) throw error;
  revalidatePath("/admin");
}

// ---------------------------------------------------------------------------
// API Platform controls
// ---------------------------------------------------------------------------

const API_PLAN_KEYS = ["free", "starter", "growth", "scale"];

// Comp or correct an org's API plan without a payment (e.g. a pilot
// customer). months=0 with "free" drops them to Free immediately.
export async function setOrgApiPlan(orgId: string, planKey: string, months: number): Promise<void> {
  await requirePlatformAdmin();
  if (!API_PLAN_KEYS.includes(planKey)) throw new Error("Unknown plan.");
  const n = Math.max(0, Math.min(24, Math.round(months)));
  const now = new Date();
  const end = new Date(now);
  end.setUTCMonth(end.getUTCMonth() + n);
  const admin = createAdminClient();
  const { error } = await admin.from("api_accounts").upsert({
    org_id: orgId,
    plan_key: planKey,
    status: "active",
    current_period_start: planKey === "free" ? null : now.toISOString(),
    current_period_end: planKey === "free" ? null : end.toISOString(),
    // Comped plans shouldn't try to charge a card that was never given.
    auto_renew: false,
    failed_renewals: 0,
    updated_at: now.toISOString(),
  });
  if (error) throw error;
  revalidatePath("/admin/api");
}

export async function adjustOrgWallet(orgId: string, amount: number, note: string): Promise<void> {
  const { email } = await requirePlatformAdmin();
  const value = Math.round(Number(amount) * 100) / 100;
  if (!Number.isFinite(value) || value === 0 || Math.abs(value) > 10_000_000) throw new Error("Enter a non-zero amount up to ₦10m.");
  const admin = createAdminClient();
  const { error } = await admin.rpc("api_wallet_credit", {
    p_org_id: orgId,
    p_amount: value,
    p_kind: value > 0 ? "admin_credit" : "admin_debit",
    p_description: `${note.trim() || (value > 0 ? "Credit" : "Debit")} (by ${email})`.slice(0, 300),
    p_reference: `admin:${orgId}:${Date.now()}`,
  });
  if (error) throw new Error(error.message.includes("below zero") ? "That would take the wallet below zero." : "Could not adjust the wallet.");
  revalidatePath("/admin/api");
}

export async function suspendOrgApi(orgId: string, reason: string): Promise<void> {
  await requirePlatformAdmin();
  const admin = createAdminClient();
  const { error } = await admin
    .from("api_accounts")
    .upsert({ org_id: orgId, suspended_at: new Date().toISOString(), suspended_reason: reason.trim().slice(0, 300) || null, updated_at: new Date().toISOString() });
  if (error) throw error;
  revalidatePath("/admin/api");
}

export async function unsuspendOrgApi(orgId: string): Promise<void> {
  await requirePlatformAdmin();
  const admin = createAdminClient();
  const { error } = await admin.from("api_accounts").update({ suspended_at: null, suspended_reason: null, updated_at: new Date().toISOString() }).eq("org_id", orgId);
  if (error) throw error;
  revalidatePath("/admin/api");
}
