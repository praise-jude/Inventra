"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdminProfile } from "@/lib/queries/session";
import { normalizePhone } from "@/lib/api-platform/validate";
import { buildDailyReport, reportLines } from "@/lib/owner-reports";
import { sendOwnerEmail } from "@/lib/email";
import { userError } from "@/lib/user-error";

export interface OwnerAlertSettings {
  dailyReport: boolean;
  instantAlerts: boolean;
  alertPhone: string;
  discountAlertPct: number;
}

export async function saveOwnerAlertSettings(input: OwnerAlertSettings): Promise<void> {
  const { profile, org } = await requireAdminProfile();
  if (profile.role !== "owner") throw userError("Only the business owner can change these.");
  const raw = input.alertPhone.trim();
  const phone = raw ? normalizePhone(raw) : null;
  if (raw && !phone) throw userError("Enter a valid phone number.");
  const pct = Math.round(Number(input.discountAlertPct));
  if (!(pct >= 1 && pct <= 100)) throw userError("Discount alert must be between 1% and 100%.");
  const { error } = await createAdminClient().from("owner_alert_settings").upsert({
    org_id: org.id,
    daily_report: input.dailyReport,
    instant_alerts: input.instantAlerts,
    alert_phone: phone,
    discount_alert_pct: pct,
    updated_at: new Date().toISOString(),
  });
  if (error) throw userError("Could not save your settings.");
  revalidatePath("/settings/owner-alerts");
}

// "Send me today's report now": same report, to the signed-in owner only.
export async function sendTestDailyReport(): Promise<void> {
  const { profile, org } = await requireAdminProfile();
  if (!profile.email) throw userError("Your account has no email address.");
  const report = await buildDailyReport(createAdminClient(), org.id);
  const { lines } = reportLines(report, org.currency);
  await sendOwnerEmail({ to: profile.email, subject: `${org.name}: today so far`, title: `${org.name} · ${report.date} (so far)`, lines });
}
