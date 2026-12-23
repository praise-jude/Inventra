import "server-only";
import crypto from "node:crypto";
import { Resend } from "resend";
import { createAdminClient } from "@/lib/supabase/admin";
import { isFeatureEnabled } from "@/lib/feature-flags-server";
import { getAdminAccounts, type AdminAccountRow } from "@/lib/queries/platform-analytics";

// Non-transactional email from Inventra to business owners (admin broadcasts
// and win-back reminders). Every message carries a working unsubscribe link,
// and opted-out addresses are removed before sending.

export type Audience = "all" | "active" | "inactive" | "free" | "paying";
type AdminClient = ReturnType<typeof createAdminClient>;

function secret() {
  return process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
}

export function unsubscribeToken(email: string): string {
  return crypto.createHmac("sha256", secret()).update(`unsubscribe:${email.toLowerCase()}`).digest("hex").slice(0, 32);
}

export function validUnsubscribeToken(email: string, token: string): boolean {
  const expected = Buffer.from(unsubscribeToken(email));
  const actual = Buffer.from(token);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function escapeHtml(v: string) {
  return v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function renderHtml(subject: string, body: string, email: string) {
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "";
  const paragraphs = body
    .trim()
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px;line-height:1.55">${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
  const unsub = `${site}/unsubscribe?e=${encodeURIComponent(email)}&t=${unsubscribeToken(email)}`;
  return `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111">
    <h2 style="margin:0 0 16px;font-size:20px">${escapeHtml(subject)}</h2>${paragraphs}
    <p style="margin-top:32px;font-size:12px;color:#888">Royal Inventra. <a href="${unsub}" style="color:#888">Unsubscribe</a> from these emails.</p>
  </div>`;
}

async function optedOut(admin: AdminClient): Promise<Set<string>> {
  const { data } = await admin.from("email_opt_outs").select("email");
  return new Set((data ?? []).map((r) => r.email));
}

export function matchesAudience(r: AdminAccountRow, audience: Audience): boolean {
  const days = r.daysInactive ?? 0;
  if (audience === "active") return days < 30;
  if (audience === "inactive") return days >= 30;
  if (audience === "free") return !r.paying;
  if (audience === "paying") return r.paying;
  return true;
}

export async function audienceEmails(audience: Audience): Promise<string[]> {
  const admin = createAdminClient();
  const [accounts, blocked] = await Promise.all([getAdminAccounts({}), optedOut(admin)]);
  const emails = accounts
    .filter((r) => r.members > r.suspendedMembers && r.ownerEmail && matchesAudience(r, audience))
    .map((r) => r.ownerEmail!.toLowerCase());
  return [...new Set(emails)].filter((e) => !blocked.has(e));
}

export async function sendMarketingEmails(recipients: string[], subject: string, body: string): Promise<{ sent: number; failed: number }> {
  if (!process.env.RESEND_API_KEY) throw new Error("Email isn't configured.");
  const resend = new Resend(process.env.RESEND_API_KEY);
  if (!process.env.RESEND_FROM_EMAIL) console.warn("[Inventra] RESEND_FROM_EMAIL not set — sending from billing@royalinventra.com.ng");
  const from = process.env.RESEND_FROM_EMAIL ?? "billing@royalinventra.com.ng";
  let sent = 0;
  let failed = 0;
  for (let i = 0; i < recipients.length; i += 100) {
    const chunk = recipients.slice(i, i + 100);
    const { error } = await resend.batch.send(chunk.map((to) => ({ from, to, subject, html: renderHtml(subject, body, to) })));
    if (error) {
      console.error("[Inventra] broadcast batch failed:", error);
      failed += chunk.length;
    } else sent += chunk.length;
  }
  return { sent, failed };
}

// Daily, only while the winback_emails switch is ON: a friendly nudge to
// owners idle for 14–60 days, at most once every 30 days per business.
export async function sendWinbackEmails(admin: AdminClient): Promise<number> {
  if (!(await isFeatureEnabled("winback_emails"))) return 0;
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const [accounts, blocked, { data: recent }] = await Promise.all([getAdminAccounts({}), optedOut(admin), admin.from("winback_emails").select("org_id").gte("sent_at", since)]);
  const skip = new Set((recent ?? []).map((r) => r.org_id));
  const due = accounts
    .filter((r) => (r.daysInactive ?? 0) >= 14 && (r.daysInactive ?? 0) <= 60 && r.members > r.suspendedMembers && r.ownerEmail && !skip.has(r.orgId) && !blocked.has(r.ownerEmail.toLowerCase()))
    .slice(0, 100);
  let sent = 0;
  for (const r of due) {
    const body = `Hello,\n\nWe haven't seen ${r.name} on Inventra for a while. Your products, sales and reports are all still here whenever you're ready.\n\nSign in any time at ${process.env.NEXT_PUBLIC_SITE_URL ?? ""}/login. If something isn't working for you, just reply to this email and tell us.`;
    const res = await sendMarketingEmails([r.ownerEmail!], "Your Inventra account is waiting for you", body);
    if (res.sent) {
      await admin.from("winback_emails").insert({ org_id: r.orgId });
      sent++;
    }
  }
  return sent;
}
