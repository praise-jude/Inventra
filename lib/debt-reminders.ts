import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { formatMoney } from "@/lib/currency";
import { sendOwnerEmail } from "@/lib/email";
import { sendSms, termiiConfigured } from "@/lib/api-platform/providers/termii";
import { createNotification } from "@/lib/notifications-service";

type Admin = ReturnType<typeof createAdminClient>;

export const DEBT_PAYMENT_PURPOSE = "debt_payment";
const OPEN_STATUSES = ["pending", "partially_paid", "overdue"];

export function siteOrigin(): string {
  return process.env.NEXT_PUBLIC_SITE_URL || "https://www.royalinventra.com.ng";
}

export function payLink(token: string): string {
  return `${siteOrigin()}/pay/${token}`;
}

export interface DebtorForReminder {
  id: string;
  org_id: string;
  customer_name: string;
  phone: string | null;
  email: string | null;
  amount_owed: number;
  pay_token: string;
}

export function reminderMessage(orgName: string, currency: string, d: Pick<DebtorForReminder, "customer_name" | "amount_owed" | "pay_token">): string {
  const first = d.customer_name.trim().split(/\s+/)[0] || "there";
  return `Hello ${first}, this is a friendly reminder from ${orgName}: your balance is ${formatMoney(Number(d.amount_owed), currency)}. You can pay securely here: ${payLink(d.pay_token)} Thank you!`;
}

// Free for the business: opens WhatsApp on the owner's own phone with the
// message ready to send.
export function whatsappLink(phone: string, message: string): string | null {
  const digits = phone.replace(/\D/g, "");
  const intl = /^0\d{10}$/.test(digits) ? `234${digits.slice(1)}` : digits;
  return intl.length >= 8 ? `https://wa.me/${intl}?text=${encodeURIComponent(message)}` : null;
}

async function isPremium(admin: Admin, orgId: string): Promise<boolean> {
  const { data, error } = await admin.rpc("org_is_premium", { p_org_id: orgId });
  return !error && data === true;
}

// Email always (free); text message only on Premium with Termii set up.
// Returns the channels that went out.
export async function sendDebtReminder(admin: Admin, debtor: DebtorForReminder, automatic: boolean): Promise<string[]> {
  const { data: org } = await admin.from("organizations").select("name, currency").eq("id", debtor.org_id).single();
  if (!org || Number(debtor.amount_owed) <= 0) return [];
  const text = reminderMessage(org.name, org.currency, debtor);
  const sent: string[] = [];

  if (debtor.email) {
    await sendOwnerEmail({
      to: debtor.email,
      subject: `Reminder from ${org.name}: ${formatMoney(Number(debtor.amount_owed), org.currency)} due`,
      title: `A reminder from ${org.name}`,
      lines: [text],
      footer: "You are receiving this because you have an open balance with this business.",
    });
    sent.push("email");
  }
  if (debtor.phone && termiiConfigured() && (await isPremium(admin, debtor.org_id))) {
    try {
      await sendSms({ to: [debtor.phone.replace(/\D/g, "").replace(/^0/, "234")], message: text });
      sent.push("sms");
    } catch (err) {
      console.error("[Inventra] debt reminder SMS failed:", debtor.id, err);
    }
  }
  if (sent.length) {
    await admin.from("debt_reminder_log").insert(sent.map((channel) => ({ org_id: debtor.org_id, debtor_id: debtor.id, channel, automatic, amount: debtor.amount_owed })));
    const { data: cur } = await admin.from("debtors").select("reminder_count").eq("id", debtor.id).single();
    await admin
      .from("debtors")
      .update({ last_reminded_at: new Date().toISOString(), reminder_count: Number(cur?.reminder_count ?? 0) + 1 })
      .eq("id", debtor.id);
  }
  return sent;
}

// Daily: businesses that switched on automatic reminders. A debtor is due a
// reminder once the due date has passed (or there is none), every N days,
// up to the business's limit.
export async function runAutoReminders(admin: Admin): Promise<{ sent: number }> {
  const { data: orgs } = await admin.from("debt_reminder_settings").select("org_id, every_days, max_reminders").eq("auto_enabled", true);
  const today = new Date(Date.now() + 3_600_000).toISOString().slice(0, 10); // Lagos date
  let sent = 0;
  for (const s of orgs ?? []) {
    const { data: org } = await admin.from("organizations").select("deleted_at").eq("id", s.org_id).maybeSingle();
    if (!org || org.deleted_at) continue;
    const cutoff = new Date(Date.now() - s.every_days * 86_400_000 + 3_600_000).toISOString();
    const { data: debtors } = await admin
      .from("debtors")
      .select("id, org_id, customer_name, phone, email, amount_owed, pay_token, due_date, last_reminded_at")
      .eq("org_id", s.org_id)
      .in("status", OPEN_STATUSES)
      .gt("amount_owed", 0)
      .eq("reminders_paused", false)
      .lt("reminder_count", s.max_reminders)
      .or(`last_reminded_at.is.null,last_reminded_at.lt.${cutoff}`)
      .limit(200);
    for (const d of (debtors ?? []).filter((x) => !x.due_date || x.due_date <= today)) {
      try {
        if ((await sendDebtReminder(admin, { ...d, amount_owed: Number(d.amount_owed) }, true)).length) sent++;
      } catch (err) {
        console.error("[Inventra] auto reminder failed:", d.id, err);
      }
    }
  }
  return { sent };
}

// Paystack confirmed a debt payment (webhook or the customer's return page).
// Idempotent: only the first call for a reference records the payment.
export async function applyDebtPayment(admin: Admin, reference: string, amountKobo: number): Promise<boolean> {
  const { data: row } = await admin.from("debt_online_payments").select("org_id, debtor_id, amount, status").eq("reference", reference).maybeSingle();
  if (!row || row.status !== "pending") return false;
  if (Math.round(Number(row.amount) * 100) !== amountKobo) {
    console.error("[Inventra] debt payment amount mismatch", reference);
    return false;
  }
  const { data: won } = await admin
    .from("debt_online_payments")
    .update({ status: "paid", paid_at: new Date().toISOString() })
    .eq("reference", reference)
    .eq("status", "pending")
    .select("reference");
  if (!won?.length) return false;
  const { error } = await admin.from("debtor_payments").insert({ org_id: row.org_id, debtor_id: row.debtor_id, amount: row.amount, note: `Paid online (${reference})` });
  if (error) throw new Error(`debtor_payments insert failed: ${error.message}`);

  const [{ data: debtor }, { data: org }, { data: staff }] = await Promise.all([
    admin.from("debtors").select("customer_name").eq("id", row.debtor_id).single(),
    admin.from("organizations").select("currency").eq("id", row.org_id).single(),
    admin.from("profiles").select("id").eq("org_id", row.org_id).in("role", ["owner", "admin"]).eq("status", "active"),
  ]);
  const title = `💰 ${debtor?.customer_name ?? "A customer"} paid ${formatMoney(Number(row.amount), org?.currency ?? "NGN")} online`;
  await Promise.all(
    (staff ?? []).map((p) =>
      createNotification(admin, { orgId: row.org_id, userId: p.id, type: "debt_paid_online", title, body: "Recorded against their balance automatically.", entityType: "debtor", entityId: row.debtor_id }),
    ),
  );
  return true;
}
