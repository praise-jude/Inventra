"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdminProfile, requireProfile } from "@/lib/queries/session";
import { canManageCustomers, UpgradeRequiredError } from "@/lib/entitlements";
import { payLink, reminderMessage, sendDebtReminder, whatsappLink } from "@/lib/debt-reminders";
import { userError } from "@/lib/user-error";

async function loadDebtor(id: string) {
  const { org } = await requireProfile();
  if (!(await canManageCustomers())) throw new UpgradeRequiredError("Debt reminders are part of Premium customer management.");
  // Read through the signed-in session so RLS (incl. branch scope) decides access.
  const supabase = await createClient();
  const { data } = await supabase
    .from("debtors")
    .select("id, org_id, customer_name, phone, email, amount_owed, pay_token, last_reminded_at, reminder_count, reminders_paused")
    .eq("id", id)
    .maybeSingle();
  if (!data || data.org_id !== org.id) throw userError("Customer not found.");
  return { org, debtor: { ...data, amount_owed: Number(data.amount_owed) } };
}

export interface ReminderInfo {
  payLink: string;
  whatsappUrl: string | null;
  message: string;
  lastRemindedAt: string | null;
  reminderCount: number;
  paused: boolean;
  canEmail: boolean;
}

export async function getReminderInfo(debtorId: string): Promise<ReminderInfo> {
  const { org, debtor } = await loadDebtor(debtorId);
  const message = reminderMessage(org.name, org.currency, debtor);
  return {
    payLink: payLink(debtor.pay_token),
    whatsappUrl: debtor.phone ? whatsappLink(debtor.phone, message) : null,
    message,
    lastRemindedAt: debtor.last_reminded_at,
    reminderCount: debtor.reminder_count,
    paused: debtor.reminders_paused,
    canEmail: !!debtor.email,
  };
}

export async function sendReminderNow(debtorId: string): Promise<{ channels: string[] }> {
  const { debtor } = await loadDebtor(debtorId);
  if (debtor.amount_owed <= 0) throw userError("This customer doesn't owe anything.");
  const channels = await sendDebtReminder(createAdminClient(), debtor, false);
  if (!channels.length) throw userError("No email on file (and text messages aren't set up). Use the WhatsApp button instead.");
  revalidatePath("/debtors");
  return { channels };
}

// The owner sent it themselves on WhatsApp: just log it.
export async function logWhatsappReminder(debtorId: string): Promise<void> {
  const { debtor } = await loadDebtor(debtorId);
  const admin = createAdminClient();
  await admin.from("debt_reminder_log").insert({ org_id: debtor.org_id, debtor_id: debtor.id, channel: "whatsapp_link", amount: debtor.amount_owed });
  await admin.from("debtors").update({ last_reminded_at: new Date().toISOString(), reminder_count: debtor.reminder_count + 1 }).eq("id", debtor.id);
}

export async function setRemindersPaused(debtorId: string, paused: boolean): Promise<void> {
  const { debtor } = await loadDebtor(debtorId);
  await createAdminClient().from("debtors").update({ reminders_paused: paused }).eq("id", debtor.id);
  revalidatePath("/debtors");
}

export interface AutoReminderSettings {
  autoEnabled: boolean;
  everyDays: number;
  maxReminders: number;
}

export async function getAutoReminderSettings(): Promise<AutoReminderSettings> {
  const { org } = await requireProfile();
  const { data } = await createAdminClient().from("debt_reminder_settings").select("auto_enabled, every_days, max_reminders").eq("org_id", org.id).maybeSingle();
  return { autoEnabled: data?.auto_enabled ?? false, everyDays: data?.every_days ?? 7, maxReminders: data?.max_reminders ?? 4 };
}

export async function saveAutoReminderSettings(input: AutoReminderSettings): Promise<void> {
  const { org } = await requireAdminProfile();
  if (!(await canManageCustomers())) throw new UpgradeRequiredError("Debt reminders are part of Premium customer management.");
  const everyDays = Math.round(input.everyDays);
  const maxReminders = Math.round(input.maxReminders);
  if (!(everyDays >= 1 && everyDays <= 60)) throw userError("Send every 1 to 60 days.");
  if (!(maxReminders >= 1 && maxReminders <= 20)) throw userError("Stop after 1 to 20 reminders.");
  const { error } = await createAdminClient()
    .from("debt_reminder_settings")
    .upsert({ org_id: org.id, auto_enabled: input.autoEnabled, every_days: everyDays, max_reminders: maxReminders, updated_at: new Date().toISOString() });
  if (error) throw userError("Could not save.");
  revalidatePath("/debtors");
}
