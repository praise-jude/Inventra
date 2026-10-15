import "server-only";
import { validationError, type ServiceModule } from "@/lib/api-platform/types";
import { arr, num, reqNum } from "@/lib/api-platform/validate";
import { denseSeries, forecastSeries, stockPlan, type ForecastOptions } from "@/lib/api-platform/forecast";
import { PRODUCT_COLUMNS, findProduct, mapProduct, salesByProductDay, type ProductRow } from "@/lib/api-platform/services/shared";

function readOptions(q: URLSearchParams | Record<string, unknown>) {
  const src = q instanceof URLSearchParams ? Object.fromEntries(q.entries()) : q;
  return {
    historyDays: num(src, "historyDays", { min: 14, max: 365, int: true }) ?? 90,
    horizonDays: num(src, "horizonDays", { min: 1, max: 180, int: true }) ?? 30,
    leadTimeDays: num(src, "leadTimeDays", { min: 0, max: 120, int: true }) ?? 7,
    coverDays: num(src, "coverDays", { min: 1, max: 180, int: true }) ?? 30,
    serviceLevel: num(src, "serviceLevel", { min: 0.5, max: 0.995 }) ?? 0.95,
  };
}

const OPTION_DOCS = {
  historyDays: "Days of sales history to learn from (14–365, default 90)",
  horizonDays: "Days to forecast (1–180, default 30)",
  leadTimeDays: "Supplier lead time in days (default 7)",
  coverDays: "Days of stock to hold after a delivery arrives (default 30)",
  serviceLevel: "Target in-stock probability for safety stock (0.5–0.995, default 0.95)",
};

export const forecastingService: ServiceModule = {
  key: "forecasting",
  routes: [
    {
      method: "GET",
      path: "/products/:product",
      summary: "Forecast demand and plan reorders for one product",
      description: "':product' accepts an ID, SKU or barcode. Learns from that product's sales in Inventra.",
      query: OPTION_DOCS,
      async handler(ctx) {
        const opts = readOptions(ctx.query);
        const product = await findProduct(ctx, ctx.params.product);
        const since = new Date(Date.now() - opts.historyDays * 86_400_000).toISOString();
        const sales = await salesByProductDay(ctx, since, [product.id]);
        const forecast = forecastSeries(denseSeries(sales.get(product.id), opts.historyDays), opts as ForecastOptions);
        const p = mapProduct(product);
        return {
          product: { id: p.id, sku: p.sku, name: p.name, qtyOnHand: p.qtyOnHand, qtyAvailable: p.qtyAvailable, reorderLevel: p.reorderLevel },
          parameters: opts,
          forecast,
          plan: stockPlan(forecast, p.qtyAvailable, opts.coverDays, opts.leadTimeDays),
        };
      },
    },
    {
      method: "GET",
      path: "/reorder",
      summary: "Reorder plan across all active products, most urgent first",
      query: { ...OPTION_DOCS, limit: "Max products to return (default 50, max 500)", includeOk: "true to include products that don't need ordering" },
      async handler(ctx) {
        const opts = readOptions(ctx.query);
        const limit = Math.min(500, Math.max(1, Number(ctx.query.get("limit")) || 50));
        const includeOk = ctx.query.get("includeOk") === "true";
        const { data, error } = await ctx.admin
          .from("products")
          .select(PRODUCT_COLUMNS)
          .eq("org_id", ctx.orgId)
          .is("archived_at", null)
          .eq("is_active", true)
          .limit(2000);
        if (error) throw error;
        const since = new Date(Date.now() - opts.historyDays * 86_400_000).toISOString();
        const sales = await salesByProductDay(ctx, since);
        const urgencyRank = { critical: 0, reorder_now: 1, ok: 2 } as const;
        const rows = (data as ProductRow[]).map((row) => {
          const p = mapProduct(row);
          const f = forecastSeries(denseSeries(sales.get(row.id), opts.historyDays), opts as ForecastOptions);
          const plan = stockPlan(f, p.qtyAvailable, opts.coverDays, opts.leadTimeDays);
          return {
            productId: p.id,
            sku: p.sku,
            name: p.name,
            supplierId: p.supplierId,
            costPrice: p.costPrice,
            averageDaily: f.averageDaily,
            forecastDemand: f.horizonDemand,
            confidence: f.confidence,
            ...plan,
            estimatedOrderCost: Math.round(plan.recommendedOrderQty * p.costPrice * 100) / 100,
          };
        });
        const filtered = rows
          .filter((r) => includeOk || r.urgency !== "ok" || r.recommendedOrderQty > 0)
          .sort((a, b) => urgencyRank[a.urgency] - urgencyRank[b.urgency] || (a.daysOfCover ?? 1e9) - (b.daysOfCover ?? 1e9))
          .slice(0, limit);
        return {
          parameters: opts,
          summary: {
            productsAnalysed: rows.length,
            critical: rows.filter((r) => r.urgency === "critical").length,
            reorderNow: rows.filter((r) => r.urgency === "reorder_now").length,
            estimatedSpend: Math.round(filtered.reduce((s, r) => s + r.estimatedOrderCost, 0) * 100) / 100,
          },
          items: filtered,
        };
      },
    },
    {
      method: "POST",
      path: "/series",
      summary: "Forecast any daily series you send",
      description: "Bring your own history (e.g. from another system). Missing days are treated as zero. Optionally pass onHand to get a reorder plan.",
      body: {
        history: [{ date: "2026-09-01", quantity: 12 }, { date: "2026-09-02", quantity: 9 }],
        horizonDays: 14,
        leadTimeDays: 5,
        serviceLevel: 0.95,
        onHand: 40,
      },
      async handler(ctx) {
        const body = await ctx.json();
        const opts = readOptions(body);
        const history = arr<Record<string, unknown>>(body, "history", { required: true, min: 3, max: 3650 });
        const byDay = new Map<string, number>();
        for (const [i, h] of history.entries()) {
          const d = typeof h?.date === "string" ? h.date : "";
          if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw validationError(`'history[${i}].date' must be YYYY-MM-DD.`);
          byDay.set(d, (byDay.get(d) ?? 0) + reqNum(h, "quantity", { min: 0 }));
        }
        const dates = [...byDay.keys()].sort();
        const span = Math.round((new Date(dates[dates.length - 1]).getTime() - new Date(dates[0]).getTime()) / 86_400_000) + 1;
        if (span > 3650) throw validationError("History can span at most 10 years.");
        const series = denseSeries(byDay, span, new Date(dates[dates.length - 1]));
        const forecast = forecastSeries(series, opts as ForecastOptions);
        const onHand = num(body, "onHand", { min: 0 });
        return { parameters: opts, forecast, plan: onHand === undefined ? null : stockPlan(forecast, onHand, opts.coverDays, opts.leadTimeDays) };
      },
    },
  ],
};
