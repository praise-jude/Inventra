"use server";

import { revalidatePath } from "next/cache";
import { requirePlatformAdmin } from "@/lib/queries/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { flagByKey } from "@/lib/feature-flags";
import { invalidateFeatureFlags } from "@/lib/feature-flags-server";
import { audienceEmails, sendMarketingEmails, type Audience } from "@/lib/marketing-email";
import { userError } from "@/lib/user-error";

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
  if (!API_PLAN_KEYS.includes(planKey)) throw userError("Unknown plan.");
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
  if (!Number.isFinite(value) || value === 0 || Math.abs(value) > 10_000_000) throw userError("Enter a non-zero amount up to ₦10m.");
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

// ---------------------------------------------------------------------------
// Account controls & feature switches
// ---------------------------------------------------------------------------

type Admin = ReturnType<typeof createAdminClient>;
const FOREVER = "876000h"; // ~100 years: Supabase Auth's way to ban until lifted
const RECYCLE_DAYS = 30;

async function logAdminAction(
  admin: Admin,
  adminEmail: string,
  action: string,
  target: { type: string; id: string; label?: string | null },
  details: Record<string, unknown> = {},
) {
  const { error } = await admin.from("admin_actions").insert({
    admin_email: adminEmail,
    action,
    target_type: target.type,
    target_id: target.id,
    target_label: target.label ?? null,
    details,
  });
  if (error) console.error("[Inventra] admin_actions insert failed:", error);
}

function platformAdminEmails(): string[] {
  return (process.env.PLATFORM_ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

async function loadProfile(admin: Admin, userId: string) {
  const { data } = await admin.from("profiles").select("id, org_id, email, role, first_name, last_name, suspended_at").eq("id", userId).maybeSingle();
  if (!data) throw userError("User not found.");
  return data;
}

export async function setFeatureFlag(key: string, enabled: boolean): Promise<void> {
  const { email } = await requirePlatformAdmin();
  const def = flagByKey(key);
  if (!def) throw userError("Unknown feature.");
  const admin = createAdminClient();
  const { error } = await admin.from("platform_feature_flags").upsert({ key, enabled, updated_at: new Date().toISOString(), updated_by: email });
  if (error) throw userError("Could not save the switch.");
  invalidateFeatureFlags();
  await logAdminAction(admin, email, enabled ? "feature.enabled" : "feature.disabled", { type: "feature", id: key, label: def.label });
  revalidatePath("/admin/features");
}

async function setUserSuspended(admin: Admin, userId: string, suspended: boolean) {
  const { error } = await admin.from("profiles").update({ suspended_at: suspended ? new Date().toISOString() : null }).eq("id", userId);
  if (error) throw userError(`Could not update the account: ${error.message}`);
  // Auth-level ban too, so a suspended user can't sign in (or refresh a
  // session) on the website or the mobile app.
  const { error: banError } = await admin.auth.admin.updateUserById(userId, { ban_duration: suspended ? FOREVER : "none" });
  if (banError) console.error("[Inventra] auth ban update failed:", userId, banError);
}

export async function suspendUser(userId: string, reason: string): Promise<void> {
  const { email } = await requirePlatformAdmin();
  const admin = createAdminClient();
  const p = await loadProfile(admin, userId);
  if (platformAdminEmails().includes(p.email.toLowerCase())) throw userError("Platform admins can't be suspended here.");
  await setUserSuspended(admin, userId, true);
  await logAdminAction(admin, email, "user.suspended", { type: "user", id: userId, label: p.email }, { reason: reason.trim() || null });
  revalidatePath("/admin/users");
}

export async function unsuspendUser(userId: string): Promise<void> {
  const { email } = await requirePlatformAdmin();
  const admin = createAdminClient();
  const p = await loadProfile(admin, userId);
  await setUserSuspended(admin, userId, false);
  await logAdminAction(admin, email, "user.unsuspended", { type: "user", id: userId, label: p.email });
  revalidatePath("/admin/users");
}

// Removes one person (not a business owner; delete the business for that).
// Users who recorded sales, stock or expenses can't be removed without
// breaking that business's history, so the database refuses; suspend them.
export async function deleteUser(userId: string, confirmEmail: string): Promise<void> {
  const { email } = await requirePlatformAdmin();
  const admin = createAdminClient();
  const p = await loadProfile(admin, userId);
  if (confirmEmail.trim().toLowerCase() !== p.email.toLowerCase()) throw userError("Type the user's email exactly to confirm.");
  if (platformAdminEmails().includes(p.email.toLowerCase())) throw userError("Platform admins can't be deleted here.");
  if (p.role === "owner") throw userError("This user owns their business. Delete the business from Accounts instead.");
  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) {
    throw userError("This user has sales, stock or other records in their business, so they can't be removed on their own. Suspend them instead.");
  }
  await logAdminAction(admin, email, "user.deleted", { type: "user", id: userId, label: p.email }, { org_id: p.org_id, role: p.role });
  revalidatePath("/admin/users");
  revalidatePath("/admin/accounts");
}

export async function setOrganizationSuspended(orgId: string, suspended: boolean, reason = ""): Promise<void> {
  const { email } = await requirePlatformAdmin();
  const admin = createAdminClient();
  const [{ data: org }, { data: members }] = await Promise.all([
    admin.from("organizations").select("name").eq("id", orgId).maybeSingle(),
    admin.from("profiles").select("id, email").eq("org_id", orgId),
  ]);
  if (!org) throw userError("Business not found.");
  if (suspended && (members ?? []).some((m) => platformAdminEmails().includes(m.email.toLowerCase()))) {
    throw userError("This business includes a platform admin and can't be suspended here.");
  }
  for (const m of members ?? []) await setUserSuspended(admin, m.id, suspended);
  await admin.from("api_accounts").upsert({
    org_id: orgId,
    suspended_at: suspended ? new Date().toISOString() : null,
    suspended_reason: suspended ? reason.trim() || "Suspended by Inventra" : null,
    updated_at: new Date().toISOString(),
  });
  await logAdminAction(
    admin,
    email,
    suspended ? "business.suspended" : "business.unsuspended",
    { type: "business", id: orgId, label: org.name },
    { members: members?.length ?? 0, reason: reason.trim() || null },
  );
  revalidatePath("/admin/accounts");
  revalidatePath("/admin/users");
}

// Moves businesses to the recycle bin: members are locked out at once, the
// data stays for RECYCLE_DAYS (the daily cron purges it after that) and
// restoreOrganization puts everything back. Refuses any business that is
// still paying or that includes a platform admin.
export async function deleteOrganizations(
  orgIds: string[],
  confirmation: string,
): Promise<{ deleted: number; skipped: { id: string; name: string; reason: string }[] }> {
  const { email } = await requirePlatformAdmin();
  if (orgIds.length === 0 || orgIds.length > 100) throw userError("Select between 1 and 100 businesses.");
  const admin = createAdminClient();
  const { data: orgs } = await admin.from("organizations").select("id, name").in("id", orgIds).is("deleted_at", null);
  if (!orgs?.length) throw userError("Businesses not found.");
  const expected = orgs.length === 1 ? orgs[0].name.trim() : "DELETE";
  if (confirmation.trim() !== expected) {
    throw userError(orgs.length === 1 ? "Type the business name exactly to confirm." : "Type DELETE to confirm.");
  }

  const now = new Date().toISOString();
  const [{ data: subs }, { data: apiAccounts }, { data: members }] = await Promise.all([
    admin.from("subscriptions").select("org_id, status, plan_key, current_period_end").in("org_id", orgIds),
    admin.from("api_accounts").select("org_id, plan_key, status, current_period_end").in("org_id", orgIds),
    admin.from("profiles").select("id, org_id, email").in("org_id", orgIds),
  ]);
  const admins = platformAdminEmails();
  const skipped: { id: string; name: string; reason: string }[] = [];
  let deleted = 0;

  for (const org of orgs) {
    const sub = subs?.find((s) => s.org_id === org.id);
    const api = apiAccounts?.find((a) => a.org_id === org.id);
    const orgMembers = (members ?? []).filter((m) => m.org_id === org.id);
    const payingApp =
      sub && sub.plan_key !== "free" && ["active", "trialing", "past_due"].includes(sub.status) && (!sub.current_period_end || sub.current_period_end > now);
    const payingApi = api && api.plan_key !== "free" && api.status === "active" && (api.current_period_end ?? "") > now;
    if (payingApp || payingApi) {
      skipped.push({ id: org.id, name: org.name, reason: "Still has a paid subscription. Cancel it first so they aren't charged." });
      continue;
    }
    if (orgMembers.some((m) => admins.includes(m.email.toLowerCase()))) {
      skipped.push({ id: org.id, name: org.name, reason: "Includes a platform admin." });
      continue;
    }
    const purgeAt = new Date(Date.now() + RECYCLE_DAYS * 86_400_000).toISOString();
    const { error } = await admin
      .from("organizations")
      .update({ deleted_at: now, deleted_by: email, purge_at: purgeAt, deleted_member_ids: orgMembers.map((m) => m.id) })
      .eq("id", org.id);
    if (error) {
      skipped.push({ id: org.id, name: org.name, reason: `Could not delete: ${error.message}` });
      continue;
    }
    for (const m of orgMembers) await setUserSuspended(admin, m.id, true);
    await admin.from("api_accounts").upsert({ org_id: org.id, suspended_at: now, suspended_reason: "Account removed", updated_at: now });
    await admin.from("storefronts").update({ enabled: false }).eq("org_id", org.id);
    deleted++;
    await logAdminAction(admin, email, "business.deleted", { type: "business", id: org.id, label: org.name }, { members: orgMembers.map((m) => m.email), purge_at: purgeAt });
  }
  revalidatePath("/admin/accounts");
  revalidatePath("/admin/users");
  revalidatePath("/admin");
  revalidatePath("/admin/recycle-bin");
  return { deleted, skipped };
}

export async function restoreOrganization(orgId: string): Promise<void> {
  const { email } = await requirePlatformAdmin();
  const admin = createAdminClient();
  const { data: org } = await admin.from("organizations").select("name, deleted_at, deleted_member_ids").eq("id", orgId).maybeSingle();
  if (!org?.deleted_at) throw userError("This business isn't in the recycle bin.");
  for (const id of org.deleted_member_ids ?? []) await setUserSuspended(admin, id, false);
  await admin.from("api_accounts").update({ suspended_at: null, suspended_reason: null, updated_at: new Date().toISOString() }).eq("org_id", orgId);
  const { error } = await admin.from("organizations").update({ deleted_at: null, deleted_by: null, purge_at: null, deleted_member_ids: [] }).eq("id", orgId);
  if (error) throw userError("Could not restore this business.");
  await logAdminAction(admin, email, "business.restored", { type: "business", id: orgId, label: org.name });
  revalidatePath("/admin/recycle-bin");
  revalidatePath("/admin/accounts");
}

export async function sendTestBroadcast(subject: string, body: string): Promise<void> {
  const { email } = await requirePlatformAdmin();
  if (!subject.trim() || !body.trim()) throw userError("Add a subject and message.");
  const res = await sendMarketingEmails([email], `[Test] ${subject.trim()}`, body);
  if (!res.sent) throw userError("The test email failed to send.");
}

export async function sendBroadcast(subject: string, body: string, audience: string, confirmation: string): Promise<{ sent: number; failed: number }> {
  const { email } = await requirePlatformAdmin();
  if (confirmation !== "SEND") throw userError("Type SEND to confirm.");
  if (!["all", "active", "inactive", "free", "paying"].includes(audience)) throw userError("Choose who to send to.");
  if (!subject.trim() || !body.trim()) throw userError("Add a subject and message.");
  const recipients = await audienceEmails(audience as Audience);
  if (recipients.length === 0) throw userError("Nobody matches that audience.");
  if (recipients.length > 2000) throw userError("Broadcasts are limited to 2,000 recipients at a time.");
  const res = await sendMarketingEmails(recipients, subject.trim(), body);
  const admin = createAdminClient();
  await admin.from("admin_broadcasts").insert({ admin_email: email, audience, subject: subject.trim(), body, recipients: res.sent, failed: res.failed });
  await logAdminAction(admin, email, "broadcast.sent", { type: "broadcast", id: audience, label: subject.trim() }, { sent: res.sent, failed: res.failed });
  revalidatePath("/admin/broadcast");
  return res;
}
