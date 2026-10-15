import "server-only";
import { validationError, type ApiContext, type ServiceModule } from "@/lib/api-platform/types";
import { dateRange, round2, str } from "@/lib/api-platform/validate";

const MAX_BATCH = 100;
const EVENT_NAME = /^[A-Za-z0-9_.:\- ]{1,80}$/;

function readEvent(raw: unknown, i: number) {
  if (!raw || typeof raw !== "object") throw validationError(`events[${i}] must be an object.`);
  const e = raw as Record<string, unknown>;
  const name = str(e, "name", { required: true, max: 80 })!;
  if (!EVENT_NAME.test(name)) throw validationError(`events[${i}].name may only contain letters, numbers, spaces and _ . : -`);
  const props = e.properties ?? {};
  if (typeof props !== "object" || Array.isArray(props)) throw validationError(`events[${i}].properties must be an object.`);
  if (JSON.stringify(props).length > 8_000) throw validationError(`events[${i}].properties is larger than 8 KB.`);
  let occurredAt = new Date();
  if (e.timestamp !== undefined) {
    occurredAt = new Date(String(e.timestamp));
    if (Number.isNaN(occurredAt.getTime())) throw validationError(`events[${i}].timestamp must be an ISO date-time.`);
    const age = Date.now() - occurredAt.getTime();
    if (age > 90 * 86_400_000 || age < -3_600_000) throw validationError(`events[${i}].timestamp must be within the last 90 days.`);
  }
  return { name, distinct_id: str(e, "distinctId", { max: 200 }) ?? null, properties: props, occurred_at: occurredAt.toISOString() };
}

async function fetchEvents(ctx: ApiContext, fromIso: string, toIso: string, names?: string[]) {
  const rows: { name: string; distinct_id: string | null; occurred_at: string; properties: Record<string, unknown> }[] = [];
  for (let page = 0; page < 100; page++) {
    let q = ctx.admin
      .from("api_events")
      .select("name, distinct_id, occurred_at, properties")
      .eq("org_id", ctx.orgId)
      .eq("environment", ctx.environment)
      .gte("occurred_at", fromIso)
      .lte("occurred_at", toIso)
      .order("occurred_at", { ascending: true })
      .range(page * 1000, page * 1000 + 999);
    if (names?.length) q = q.in("name", names);
    const { data, error } = await q;
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

export const analyticsService: ServiceModule = {
  key: "analytics",
  routes: [
    {
      method: "POST",
      path: "/events",
      summary: "Create (track) events",
      description: `Send one event, or up to ${MAX_BATCH} as { events: [...] }. One API call regardless of batch size.`,
      body: { events: [{ name: "checkout_started", distinctId: "user_8812", properties: { cartValue: 45000, channel: "web" } }] },
      async handler(ctx) {
        const body = await ctx.json();
        const list = Array.isArray(body.events) ? body.events : [body];
        if (list.length === 0 || list.length > MAX_BATCH) throw validationError(`Send between 1 and ${MAX_BATCH} events per call.`);
        const rows = list.map((e: unknown, i: number) => ({ ...readEvent(e, i), org_id: ctx.orgId, environment: ctx.environment }));
        const { error } = await ctx.admin.from("api_events").insert(rows);
        if (error) throw error;
        return { accepted: rows.length };
      },
    },
    {
      method: "GET",
      path: "/events/summary",
      summary: "Event counts and unique users",
      query: { from: "YYYY-MM-DD (default 30 days ago)", to: "YYYY-MM-DD (default today)", name: "Optional single event name" },
      async handler(ctx) {
        const { from, to, fromIso, toIso } = dateRange(ctx.query);
        const name = ctx.query.get("name");
        const events = await fetchEvents(ctx, fromIso, toIso, name ? [name] : undefined);
        const byName = new Map<string, { count: number; users: Set<string> }>();
        const byDay = new Map<string, number>();
        const users = new Set<string>();
        for (const e of events) {
          const row = byName.get(e.name) ?? { count: 0, users: new Set<string>() };
          row.count++;
          if (e.distinct_id) {
            row.users.add(e.distinct_id);
            users.add(e.distinct_id);
          }
          byName.set(e.name, row);
          const day = e.occurred_at.slice(0, 10);
          byDay.set(day, (byDay.get(day) ?? 0) + 1);
        }
        return {
          from,
          to,
          totalEvents: events.length,
          uniqueUsers: users.size,
          events: [...byName.entries()].map(([n, r]) => ({ name: n, count: r.count, uniqueUsers: r.users.size })).sort((a, b) => b.count - a.count),
          daily: [...byDay.entries()].sort().map(([date, count]) => ({ date, count })),
        };
      },
    },
    {
      method: "GET",
      path: "/funnel",
      summary: "Conversion funnel",
      description: "Counts users who did each step in order (each step after the previous one) within the window.",
      query: { steps: "Comma-separated event names, 2–10 steps", from: "YYYY-MM-DD", to: "YYYY-MM-DD" },
      async handler(ctx) {
        const steps = (ctx.query.get("steps") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
        if (steps.length < 2 || steps.length > 10) throw validationError("'steps' must list 2 to 10 event names, comma-separated.");
        const { from, to, fromIso, toIso } = dateRange(ctx.query);
        const events = await fetchEvents(ctx, fromIso, toIso, steps);
        const progress = new Map<string, { step: number; at: string }>();
        for (const e of events) {
          if (!e.distinct_id) continue;
          const p = progress.get(e.distinct_id) ?? { step: 0, at: "" };
          if (p.step < steps.length && e.name === steps[p.step] && e.occurred_at >= p.at) {
            progress.set(e.distinct_id, { step: p.step + 1, at: e.occurred_at });
          }
        }
        const counts = steps.map((_, i) => [...progress.values()].filter((p) => p.step > i).length);
        return {
          from,
          to,
          steps: steps.map((name, i) => ({
            name,
            users: counts[i],
            conversionFromStart: counts[0] ? round2((counts[i] / counts[0]) * 100) : 0,
            conversionFromPrevious: i === 0 ? 100 : counts[i - 1] ? round2((counts[i] / counts[i - 1]) * 100) : 0,
          })),
        };
      },
    },
    {
      method: "GET",
      path: "/sales/summary",
      summary: "Sales KPIs and daily revenue",
      description: "From the sales recorded in Inventra.",
      query: { from: "YYYY-MM-DD", to: "YYYY-MM-DD" },
      async handler(ctx) {
        const { from, to, fromIso, toIso } = dateRange(ctx.query);
        const sales: { total: number; discount_amount: number; tax_amount: number; created_at: string; customer_id: string | null }[] = [];
        for (let page = 0; page < 100; page++) {
          const { data, error } = await ctx.admin
            .from("sales")
            .select("total, discount_amount, tax_amount, created_at, customer_id")
            .eq("org_id", ctx.orgId)
            .gte("created_at", fromIso)
            .lte("created_at", toIso)
            .range(page * 1000, page * 1000 + 999);
          if (error) throw error;
          sales.push(...(data ?? []));
          if (!data || data.length < 1000) break;
        }
        const byDay = new Map<string, { revenue: number; orders: number }>();
        let revenue = 0, discounts = 0, tax = 0;
        const customers = new Set<string>();
        for (const s of sales) {
          const t = Number(s.total);
          revenue += t;
          discounts += Number(s.discount_amount);
          tax += Number(s.tax_amount);
          if (s.customer_id) customers.add(s.customer_id);
          const day = s.created_at.slice(0, 10);
          const row = byDay.get(day) ?? { revenue: 0, orders: 0 };
          row.revenue += t;
          row.orders++;
          byDay.set(day, row);
        }
        return {
          from,
          to,
          revenue: round2(revenue),
          orders: sales.length,
          averageOrderValue: sales.length ? round2(revenue / sales.length) : 0,
          discounts: round2(discounts),
          taxCollected: round2(tax),
          identifiedCustomers: customers.size,
          daily: [...byDay.entries()].sort().map(([date, r]) => ({ date, revenue: round2(r.revenue), orders: r.orders })),
        };
      },
    },
    {
      method: "GET",
      path: "/sales/top-products",
      summary: "Best-selling products by units and revenue",
      query: { from: "YYYY-MM-DD", to: "YYYY-MM-DD", limit: "1–100, default 10" },
      async handler(ctx) {
        const { from, to, fromIso, toIso } = dateRange(ctx.query);
        const limit = Math.min(100, Math.max(1, Number(ctx.query.get("limit")) || 10));
        const agg = new Map<string, { units: number; revenue: number; sku: string; name: string }>();
        for (let page = 0; page < 100; page++) {
          const { data, error } = await ctx.admin
            .from("stock_movements")
            .select("product_id, qty_delta, unit_price, products(sku, name)")
            .eq("org_id", ctx.orgId)
            .eq("type", "sale")
            .gte("created_at", fromIso)
            .lte("created_at", toIso)
            .range(page * 1000, page * 1000 + 999);
          if (error) throw error;
          for (const m of (data ?? []) as Record<string, any>[]) {
            const qty = Math.abs(m.qty_delta);
            const row = agg.get(m.product_id) ?? { units: 0, revenue: 0, sku: m.products?.sku ?? "", name: m.products?.name ?? "" };
            row.units += qty;
            row.revenue += qty * Number(m.unit_price ?? 0);
            agg.set(m.product_id, row);
          }
          if (!data || data.length < 1000) break;
        }
        return {
          from,
          to,
          items: [...agg.entries()]
            .map(([productId, r]) => ({ productId, sku: r.sku, name: r.name, unitsSold: r.units, revenue: round2(r.revenue) }))
            .sort((a, b) => b.revenue - a.revenue)
            .slice(0, limit),
        };
      },
    },
  ],
};
