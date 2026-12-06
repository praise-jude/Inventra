import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { formatMoney } from "@/lib/currency";
import { sendOwnerEmail } from "@/lib/email";
import { createNotification } from "@/lib/notifications-service";
import { sendSms, termiiConfigured } from "@/lib/api-platform/providers/termii";

type Admin = ReturnType<typeof createAdminClient>;

// Nigeria has no daylight saving: a business day is midnight-to-midnight +01:00.
const LAGOS_OFFSET_MS = 60 * 60_000;

export function lagosDayBounds(now = new Date()): { date: string; start: string; end: string } {
  const local = new Date(now.getTime() + LAGOS_OFFSET_MS);
  const date = local.toISOString().slice(0, 10);
  const start = new Date(Date.parse(`${date}T00:00:00Z`) - LAGOS_OFFSET_MS);
  return { date, start: start.toISOString(), end: new Date(start.getTime() + 86_400_000).toISOString() };
}

interface OrgInfo {
  id: string;
  name: string;
  currency: string;
}

interface Settings {
  daily_report: boolean;
  instant_alerts: boolean;
  alert_phone: string | null;
}

const DEFAULT_SETTINGS: Settings = { daily_report: true, instant_alerts: true, alert_phone: null };

async function loadSettings(admin: Admin, orgId: string): Promise<Settings> {
  const { data } = await admin.from("owner_alert_settings").select("daily_report, instant_alerts, alert_phone").eq("org_id", orgId).maybeSingle();
  return data ?? DEFAULT_SETTINGS;
}

async function isPremium(admin: Admin, orgId: string): Promise<boolean> {
  const { data, error } = await admin.rpc("org_is_premium", { p_org_id: orgId });
  return !error && data === true;
}

// Every active owner gets it in the app (and phone push) and by email.
// The text message (WhatsApp or SMS through Termii) goes to the alert phone
// on Premium only, because each message costs money.
async function sendToOwners(
  admin: Admin,
  org: OrgInfo,
  settings: Settings,
  msg: { type: string; subject: string; title: string; lines: string[]; short: string },
): Promise<void> {
  const { data: owners } = await admin.from("profiles").select("id, email").eq("org_id", org.id).eq("role", "owner").eq("status", "active");
  const footer = `Change these messages in Settings → Reports & alerts: ${process.env.NEXT_PUBLIC_SITE_URL || "https://www.royalinventra.com.ng"}/settings/owner-alerts`;
  await Promise.all(
    (owners ?? []).flatMap((o) => [
      createNotification(admin, { orgId: org.id, userId: o.id, type: msg.type, title: msg.title, body: msg.short }),
      o.email ? sendOwnerEmail({ to: o.email, subject: msg.subject, title: msg.title, lines: msg.lines, footer }) : Promise.resolve(),
    ]),
  );
  if (settings.alert_phone && termiiConfigured() && (await isPremium(admin, org.id))) {
    try {
      await sendSms({ to: [settings.alert_phone], message: `${org.name}: ${msg.short}`.slice(0, 600) });
    } catch (err) {
      console.error("[Inventra] owner text message failed:", org.id, err);
    }
  }
}

async function names(admin: Admin, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  if (!unique.length) return new Map();
  const { data } = await admin.from("profiles").select("id, first_name, last_name").in("id", unique);
  return new Map((data ?? []).map((p) => [p.id, `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() || "A staff member"]));
}

const lagosTime = (iso: string) => new Date(iso).toLocaleTimeString("en-NG", { timeZone: "Africa/Lagos", hour: "2-digit", minute: "2-digit" });

// ---------------------------------------------------------------------------
// Instant alerts (queued by database triggers)
// ---------------------------------------------------------------------------

interface AlertRow {
  id: string;
  org_id: string;
  kind: "sale_voided" | "big_discount" | "cash_mismatch";
  actor_id: string | null;
  details: Record<string, any>;
  created_at: string;
}

export async function dispatchPendingAlerts(admin: Admin, limit = 50): Promise<number> {
  const { data: pending } = await admin
    .from("owner_alerts")
    .select("id, org_id, kind, actor_id, details, created_at")
    .is("sent_at", null)
    .order("created_at", { ascending: true })
    .limit(limit);
  let sent = 0;
  for (const alert of (pending ?? []) as AlertRow[]) {
    // Claim it first so two pings never send the same alert twice.
    const { data: claimed } = await admin.from("owner_alerts").update({ sent_at: new Date().toISOString() }).eq("id", alert.id).is("sent_at", null).select("id");
    if (!claimed?.length) continue;
    try {
      await sendAlert(admin, alert);
      sent++;
    } catch (err) {
      console.error("[Inventra] owner alert failed:", alert.id, err);
    }
  }
  return sent;
}

async function sendAlert(admin: Admin, alert: AlertRow): Promise<void> {
  const { data: org } = await admin.from("organizations").select("id, name, currency, deleted_at").eq("id", alert.org_id).maybeSingle();
  if (!org || org.deleted_at) return;
  const settings = await loadSettings(admin, org.id);
  if (!settings.instant_alerts) return;
  const d = alert.details;
  const who = await names(admin, [alert.actor_id, d.sold_by, d.closed_by]);
  const money = (n: unknown) => formatMoney(Number(n ?? 0), org.currency);
  const at = lagosTime(alert.created_at);

  if (alert.kind === "sale_voided") {
    const by = who.get(alert.actor_id ?? "") ?? "Someone";
    const seller = who.get(d.sold_by ?? "");
    const short = `${by} deleted a sale of ${money(d.total)} at ${at}.`;
    await sendToOwners(admin, org, settings, {
      type: "owner_alert_void",
      subject: `⚠ Sale deleted: ${money(d.total)}`,
      title: "A sale was deleted",
      short,
      lines: [
        short,
        `Sale made: ${d.sold_at ? new Date(d.sold_at).toLocaleString("en-NG", { timeZone: "Africa/Lagos" }) : "unknown"}${seller ? ` by ${seller}` : ""}`,
        ...(d.notes ? [`Note on the sale: ${d.notes}`] : []),
        "",
        "If you didn't expect this, check the Audit Log.",
      ],
    });
  } else if (alert.kind === "big_discount") {
    const seller = who.get(d.sold_by ?? "") ?? "A staff member";
    const short = `${seller} gave a ${d.pct}% discount (${money(d.discount)} off ${money(d.subtotal)}) at ${at}.`;
    await sendToOwners(admin, org, settings, {
      type: "owner_alert_discount",
      subject: `⚠ Big discount: ${d.pct}% off`,
      title: "A big discount was given",
      short,
      lines: [short, `Customer paid: ${money(d.total)}`, "", "You can change when this alert is sent in Settings → Reports & alerts."],
    });
  } else if (alert.kind === "cash_mismatch") {
    let branch = "a branch";
    if (d.warehouse_id) {
      const { data: w } = await admin.from("warehouses").select("name").eq("id", d.warehouse_id).maybeSingle();
      if (w?.name) branch = w.name;
    }
    const diff = Number(d.difference ?? 0);
    const short = `Cash ${diff < 0 ? "SHORT" : "OVER"} by ${money(Math.abs(diff))} at ${branch} (${d.business_date}).`;
    await sendToOwners(admin, org, settings, {
      type: "owner_alert_cash",
      subject: `⚠ ${short}`,
      title: `Cash ${diff < 0 ? "shortage" : "overage"} at closing`,
      short,
      lines: [short, `Expected in the till: ${money(d.expected)}`, `Counted: ${money(d.counted)}`, `Closed by: ${who.get(d.closed_by ?? "") ?? "unknown"}`],
    });
  }
}

// ---------------------------------------------------------------------------
// Nightly report
// ---------------------------------------------------------------------------

async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < 50_000; from += 1000) {
    const { data } = await page(from, from + 999);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

export interface DailyReport {
  date: string;
  salesCount: number;
  revenue: number;
  profit: number;
  discounts: number;
  byMethod: Record<string, number>;
  expenses: number;
  voids: number;
  bigDiscounts: number;
  lowStock: { name: string; qty: number }[];
  topSellers: { name: string; qty: number }[];
}

export async function buildDailyReport(admin: Admin, orgId: string, now = new Date()): Promise<DailyReport> {
  const { date, start, end } = lagosDayBounds(now);
  const [sales, payments, movements, alerts, low, expenses] = await Promise.all([
    fetchAll<{ total: number; discount_amount: number }>((a, b) =>
      admin.from("sales").select("total, discount_amount").eq("org_id", orgId).gte("created_at", start).lt("created_at", end).range(a, b),
    ),
    fetchAll<{ method: string; amount: number }>((a, b) =>
      admin.from("sale_payments").select("method, amount, sales!inner(created_at)").eq("org_id", orgId).gte("sales.created_at", start).lt("sales.created_at", end).range(a, b),
    ),
    fetchAll<{ qty_delta: number; unit_price: number | null; products: { name: string; cost_price: number } | null }>((a, b) =>
      admin
        .from("stock_movements")
        .select("qty_delta, unit_price, products(name, cost_price)")
        .eq("org_id", orgId)
        .eq("type", "sale")
        .gte("created_at", start)
        .lt("created_at", end)
        .range(a, b) as unknown as PromiseLike<{ data: { qty_delta: number; unit_price: number | null; products: { name: string; cost_price: number } | null }[] | null }>,
    ),
    admin.from("owner_alerts").select("kind").eq("org_id", orgId).gte("created_at", start).lt("created_at", end),
    admin.from("products").select("name, qty_on_hand").eq("org_id", orgId).eq("needs_reorder", true).is("archived_at", null).order("qty_on_hand").limit(8),
    admin.from("expenses").select("amount").eq("org_id", orgId).gte("created_at", start).lt("created_at", end),
  ]);

  const byMethod: Record<string, number> = {};
  for (const p of payments) byMethod[p.method] = (byMethod[p.method] ?? 0) + Number(p.amount);

  let profit = 0;
  const sold = new Map<string, number>();
  for (const m of movements) {
    const qty = -Number(m.qty_delta);
    profit += qty * (Number(m.unit_price ?? 0) - Number(m.products?.cost_price ?? 0));
    const name = m.products?.name ?? "Item";
    sold.set(name, (sold.get(name) ?? 0) + qty);
  }

  return {
    date,
    salesCount: sales.length,
    revenue: sales.reduce((s, x) => s + Number(x.total), 0),
    profit,
    discounts: sales.reduce((s, x) => s + Number(x.discount_amount), 0),
    byMethod,
    expenses: (expenses.data ?? []).reduce((s, x: { amount: number }) => s + Number(x.amount), 0),
    voids: (alerts.data ?? []).filter((a) => a.kind === "sale_voided").length,
    bigDiscounts: (alerts.data ?? []).filter((a) => a.kind === "big_discount").length,
    lowStock: (low.data ?? []).map((p) => ({ name: p.name, qty: p.qty_on_hand })),
    topSellers: [...sold.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, qty]) => ({ name, qty })),
  };
}

const METHOD_LABEL: Record<string, string> = { cash: "Cash", card: "Card", bank_transfer: "Transfer", mobile_money: "Mobile money" };

export function reportLines(r: DailyReport, currency: string): { lines: string[]; short: string } {
  const money = (n: number) => formatMoney(n, currency);
  const lines = [
    `Sales: ${r.salesCount} · Takings: ${money(r.revenue)}`,
    `Estimated profit: ${money(r.profit)}`,
    ...Object.entries(r.byMethod).map(([m, v]) => `${METHOD_LABEL[m] ?? m}: ${money(v)}`),
    `Cash expected in the till from sales: ${money(r.byMethod.cash ?? 0)}`,
    ...(r.expenses ? [`Expenses recorded: ${money(r.expenses)}`] : []),
    ...(r.discounts ? [`Discounts given: ${money(r.discounts)}`] : []),
    ...(r.voids || r.bigDiscounts ? [`⚠ Deleted sales: ${r.voids} · Big discounts: ${r.bigDiscounts}`] : []),
    "",
    ...(r.topSellers.length ? [`Best sellers: ${r.topSellers.map((t) => `${t.name} (${t.qty})`).join(", ")}`] : []),
    ...(r.lowStock.length ? [`Running low: ${r.lowStock.map((p) => `${p.name} (${p.qty} left)`).join(", ")}`] : ["Nothing is running low."]),
  ];
  const short =
    `${r.date}: ${r.salesCount} sales, ${money(r.revenue)} taken, profit ~${money(r.profit)}, cash ${money(r.byMethod.cash ?? 0)}.` +
    (r.voids ? ` ${r.voids} deleted sale(s).` : "") +
    (r.lowStock.length ? ` Low: ${r.lowStock.slice(0, 3).map((p) => p.name).join(", ")}.` : "");
  return { lines, short };
}

export async function sendDailyReports(admin: Admin, now = new Date()): Promise<{ sent: number; skipped: number }> {
  const { start, end } = lagosDayBounds(now);
  // Only businesses that sold something today: no empty reports for idle accounts.
  const active = await fetchAll<{ org_id: string }>((a, b) => admin.from("sales").select("org_id").gte("created_at", start).lt("created_at", end).order("org_id").range(a, b));
  const orgIds = [...new Set(active.map((r) => r.org_id))];
  let sent = 0;
  let skipped = 0;
  for (const orgId of orgIds) {
    try {
      const { data: org } = await admin.from("organizations").select("id, name, currency, deleted_at").eq("id", orgId).maybeSingle();
      if (!org || org.deleted_at) continue;
      const settings = await loadSettings(admin, orgId);
      if (!settings.daily_report) {
        skipped++;
        continue;
      }
      const report = await buildDailyReport(admin, orgId, now);
      const { lines, short } = reportLines(report, org.currency);
      await sendToOwners(admin, org, settings, {
        type: "owner_daily_report",
        subject: `${org.name}: today's sales ${formatMoney(report.revenue, org.currency)}`,
        title: `${org.name} · ${report.date}`,
        lines,
        short,
      });
      sent++;
    } catch (err) {
      console.error("[Inventra] daily report failed:", orgId, err);
    }
  }
  return { sent, skipped };
}
