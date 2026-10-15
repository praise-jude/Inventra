import "server-only";
import type { ApiContext, ServiceModule } from "@/lib/api-platform/types";
import { dateRange, round2 } from "@/lib/api-platform/validate";

// A fixed, conventional chart of accounts the generated journal posts to.
// Codes follow the common 1xxx assets / 2xxx liabilities / 4xxx revenue /
// 5xxx cost of sales / 6xxx expenses layout so it maps cleanly onto
// QuickBooks, Xero and Sage default charts on import.
export const CHART_OF_ACCOUNTS = [
  { code: "1000", name: "Cash on Hand", type: "asset" },
  { code: "1010", name: "Bank", type: "asset" },
  { code: "1020", name: "Card Clearing", type: "asset" },
  { code: "1030", name: "Mobile Money", type: "asset" },
  { code: "1100", name: "Accounts Receivable", type: "asset" },
  { code: "1200", name: "Inventory", type: "asset" },
  { code: "2100", name: "VAT Payable", type: "liability" },
  { code: "4000", name: "Sales Revenue", type: "revenue" },
  { code: "5000", name: "Cost of Goods Sold", type: "expense" },
  { code: "6000", name: "Rent", type: "expense" },
  { code: "6010", name: "Salaries", type: "expense" },
  { code: "6020", name: "Transport", type: "expense" },
  { code: "6030", name: "Utilities", type: "expense" },
  { code: "6040", name: "Logistics", type: "expense" },
  { code: "6050", name: "Inventory Purchases (expensed)", type: "expense" },
  { code: "6900", name: "Miscellaneous Expenses", type: "expense" },
] as const;

const PAYMENT_ACCOUNT: Record<string, string> = { cash: "1000", bank_transfer: "1010", card: "1020", mobile_money: "1030" };
const EXPENSE_ACCOUNT: Record<string, string> = {
  rent: "6000",
  salary: "6010",
  transport: "6020",
  utilities: "6030",
  logistics: "6040",
  inventory_purchase: "6050",
  miscellaneous: "6900",
};
const accountName = (code: string) => CHART_OF_ACCOUNTS.find((a) => a.code === code)?.name ?? code;

interface JournalLine {
  account: string;
  accountName: string;
  debit: number;
  credit: number;
}
interface JournalEntry {
  date: string;
  reference: string;
  source: "sale" | "expense";
  description: string;
  lines: JournalLine[];
}

async function pageAll<T>(fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>, max = 100): Promise<T[]> {
  const out: T[] = [];
  for (let page = 0; page < max; page++) {
    const { data, error } = await fetchPage(page * 1000, page * 1000 + 999);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

// Builds the double-entry journal for a period from the org's sales,
// payments, sale stock movements (for COGS at current product cost) and
// expenses.
async function buildJournal(ctx: ApiContext, fromIso: string, toIso: string, fromDate: string, toDate: string) {
  const [sales, expenses] = await Promise.all([
    pageAll<{ id: string; subtotal: number; discount_amount: number; tax_amount: number; total: number; created_at: string; walk_in_name: string | null }>((a, b) =>
      ctx.admin.from("sales").select("id, subtotal, discount_amount, tax_amount, total, created_at, walk_in_name").eq("org_id", ctx.orgId).gte("created_at", fromIso).lte("created_at", toIso).order("created_at").range(a, b),
    ),
    pageAll<{ id: string; category: string; description: string | null; amount: number; incurred_at: string }>((a, b) =>
      ctx.admin.from("expenses").select("id, category, description, amount, incurred_at").eq("org_id", ctx.orgId).gte("incurred_at", fromDate).lte("incurred_at", toDate).order("incurred_at").range(a, b),
    ),
  ]);

  const saleIds = sales.map((s) => s.id);
  const payments = new Map<string, { method: string; amount: number }[]>();
  const cogs = new Map<string, number>();
  for (let i = 0; i < saleIds.length; i += 200) {
    const chunk = saleIds.slice(i, i + 200);
    const [pays, moves] = await Promise.all([
      ctx.admin.from("sale_payments").select("sale_id, method, amount").in("sale_id", chunk),
      ctx.admin.from("stock_movements").select("sale_id, qty_delta, products(cost_price)").eq("type", "sale").in("sale_id", chunk),
    ]);
    if (pays.error) throw pays.error;
    if (moves.error) throw moves.error;
    for (const p of pays.data ?? []) {
      const list = payments.get(p.sale_id) ?? [];
      list.push({ method: p.method, amount: Number(p.amount) });
      payments.set(p.sale_id, list);
    }
    for (const m of (moves.data ?? []) as Record<string, any>[]) {
      cogs.set(m.sale_id, (cogs.get(m.sale_id) ?? 0) + Math.abs(m.qty_delta) * Number(m.products?.cost_price ?? 0));
    }
  }

  const entries: JournalEntry[] = [];
  for (const s of sales) {
    const total = Number(s.total);
    const tax = Number(s.tax_amount);
    const revenue = round2(total - tax);
    const lines: JournalLine[] = [];
    let paid = 0;
    const byAccount = new Map<string, number>();
    for (const p of payments.get(s.id) ?? []) {
      const acct = PAYMENT_ACCOUNT[p.method] ?? "1000";
      byAccount.set(acct, (byAccount.get(acct) ?? 0) + p.amount);
      paid += p.amount;
    }
    for (const [acct, amount] of byAccount) lines.push({ account: acct, accountName: accountName(acct), debit: round2(Math.min(amount, total)), credit: 0 });
    const unpaid = round2(total - Math.min(paid, total));
    if (unpaid > 0) lines.push({ account: "1100", accountName: accountName("1100"), debit: unpaid, credit: 0 });
    lines.push({ account: "4000", accountName: accountName("4000"), debit: 0, credit: revenue });
    if (tax > 0) lines.push({ account: "2100", accountName: accountName("2100"), debit: 0, credit: round2(tax) });
    const cost = round2(cogs.get(s.id) ?? 0);
    if (cost > 0) {
      lines.push({ account: "5000", accountName: accountName("5000"), debit: cost, credit: 0 });
      lines.push({ account: "1200", accountName: accountName("1200"), debit: 0, credit: cost });
    }
    // Overpayment (change given) rounding guard: keep every entry balanced.
    const diff = round2(lines.reduce((t, l) => t + l.debit - l.credit, 0));
    if (diff !== 0) lines[0].debit = round2(lines[0].debit - diff);
    entries.push({ date: s.created_at.slice(0, 10), reference: `SALE-${s.id.slice(0, 8)}`, source: "sale", description: `Sale${s.walk_in_name ? ` to ${s.walk_in_name}` : ""}`, lines });
  }
  for (const e of expenses) {
    const acct = EXPENSE_ACCOUNT[e.category] ?? "6900";
    const amount = round2(Number(e.amount));
    entries.push({
      date: e.incurred_at,
      reference: `EXP-${e.id.slice(0, 8)}`,
      source: "expense",
      description: e.description || `${e.category} expense`,
      lines: [
        { account: acct, accountName: accountName(acct), debit: amount, credit: 0 },
        { account: "1000", accountName: accountName("1000"), debit: 0, credit: amount },
      ],
    });
  }
  entries.sort((a, b) => a.date.localeCompare(b.date));
  return { entries, sales, expenses, cogs };
}

function csvCell(v: string | number) {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const accountingService: ServiceModule = {
  key: "accounting",
  routes: [
    {
      method: "GET",
      path: "/chart-of-accounts",
      summary: "The chart of accounts used by the journal",
      async handler() {
        return CHART_OF_ACCOUNTS;
      },
    },
    {
      method: "GET",
      path: "/profit-and-loss",
      summary: "Profit and loss statement",
      description: "Revenue excludes VAT. Cost of goods sold uses each product's current cost price.",
      query: { from: "YYYY-MM-DD (default 30 days ago)", to: "YYYY-MM-DD (default today)" },
      async handler(ctx) {
        const { from, to, fromIso, toIso } = dateRange(ctx.query);
        const { sales, expenses, cogs } = await buildJournal(ctx, fromIso, toIso, from, to);
        const grossSales = sales.reduce((s, x) => s + Number(x.subtotal), 0);
        const discounts = sales.reduce((s, x) => s + Number(x.discount_amount), 0);
        const tax = sales.reduce((s, x) => s + Number(x.tax_amount), 0);
        const netRevenue = sales.reduce((s, x) => s + Number(x.total) - Number(x.tax_amount), 0);
        const cost = [...cogs.values()].reduce((s, c) => s + c, 0);
        const byCat = new Map<string, number>();
        for (const e of expenses) byCat.set(e.category, (byCat.get(e.category) ?? 0) + Number(e.amount));
        const totalExpenses = [...byCat.values()].reduce((s, v) => s + v, 0);
        const grossProfit = netRevenue - cost;
        return {
          from,
          to,
          revenue: { grossSales: round2(grossSales), discounts: round2(discounts), netRevenue: round2(netRevenue), vatCollected: round2(tax), orders: sales.length },
          costOfGoodsSold: round2(cost),
          grossProfit: round2(grossProfit),
          grossMarginPercent: netRevenue ? round2((grossProfit / netRevenue) * 100) : 0,
          operatingExpenses: {
            total: round2(totalExpenses),
            byCategory: [...byCat.entries()].map(([category, amount]) => ({ category, account: EXPENSE_ACCOUNT[category] ?? "6900", amount: round2(amount) })).sort((a, b) => b.amount - a.amount),
          },
          netProfit: round2(grossProfit - totalExpenses),
          netMarginPercent: netRevenue ? round2(((grossProfit - totalExpenses) / netRevenue) * 100) : 0,
        };
      },
    },
    {
      method: "GET",
      path: "/journal",
      summary: "Double-entry journal for a period",
      description: "format=csv returns a flat journal CSV (Date, Reference, Description, Account Code, Account, Debit, Credit) ready for QuickBooks, Xero or Sage import.",
      query: { from: "YYYY-MM-DD", to: "YYYY-MM-DD", format: "json | csv" },
      async handler(ctx) {
        const { from, to, fromIso, toIso } = dateRange(ctx.query);
        const { entries } = await buildJournal(ctx, fromIso, toIso, from, to);
        if (ctx.query.get("format") === "csv") {
          const rows = [["Date", "Reference", "Description", "Account Code", "Account", "Debit", "Credit"]];
          for (const e of entries) for (const l of e.lines) rows.push([e.date, e.reference, e.description, l.account, l.accountName, l.debit ? l.debit.toFixed(2) : "", l.credit ? l.credit.toFixed(2) : ""]);
          return new Response(rows.map((r) => r.map(csvCell).join(",")).join("\n"), {
            headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="journal_${from}_${to}.csv"` },
          });
        }
        return { from, to, entryCount: entries.length, entries };
      },
    },
    {
      method: "GET",
      path: "/trial-balance",
      summary: "Trial balance for a period",
      query: { from: "YYYY-MM-DD", to: "YYYY-MM-DD" },
      async handler(ctx) {
        const { from, to, fromIso, toIso } = dateRange(ctx.query);
        const { entries } = await buildJournal(ctx, fromIso, toIso, from, to);
        const totals = new Map<string, { debit: number; credit: number }>();
        for (const e of entries) for (const l of e.lines) {
          const t = totals.get(l.account) ?? { debit: 0, credit: 0 };
          t.debit += l.debit;
          t.credit += l.credit;
          totals.set(l.account, t);
        }
        const accounts = CHART_OF_ACCOUNTS.filter((a) => totals.has(a.code)).map((a) => {
          const t = totals.get(a.code)!;
          const net = t.debit - t.credit;
          return { account: a.code, name: a.name, type: a.type, debit: net > 0 ? round2(net) : 0, credit: net < 0 ? round2(-net) : 0 };
        });
        const totalDebit = round2(accounts.reduce((s, a) => s + a.debit, 0));
        const totalCredit = round2(accounts.reduce((s, a) => s + a.credit, 0));
        return { from, to, accounts, totalDebit, totalCredit, balanced: Math.abs(totalDebit - totalCredit) < 0.01 };
      },
    },
  ],
};
