import "server-only";
import { validationError, type ApiContext, type ServiceModule } from "@/lib/api-platform/types";
import { num } from "@/lib/api-platform/validate";
import { PRODUCT_COLUMNS, findProduct, mapProduct, type ProductRow } from "@/lib/api-platform/services/shared";

interface Baskets {
  baskets: Map<string, Set<string>>;
  productCount: Map<string, number>;
  pairCount: Map<string, Map<string, number>>;
  totalBaskets: number;
}

// Market-basket statistics from sale movements grouped by sale_id. Cached
// per org for a few minutes — every recommendations call would otherwise
// re-read up to 50k ledger rows.
const cache = new Map<string, { at: number; value: Baskets }>();
const CACHE_MS = 5 * 60_000;

async function loadBaskets(ctx: ApiContext, days = 180): Promise<Baskets> {
  const cacheKey = `${ctx.orgId}:${days}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const baskets = new Map<string, Set<string>>();
  const pageSize = 1000;
  for (let page = 0; page < 50; page++) {
    const { data, error } = await ctx.admin
      .from("stock_movements")
      .select("sale_id, product_id")
      .eq("org_id", ctx.orgId)
      .eq("type", "sale")
      .not("sale_id", "is", null)
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .range(page * pageSize, page * pageSize + pageSize - 1);
    if (error) throw error;
    for (const row of data ?? []) {
      const set = baskets.get(row.sale_id) ?? new Set<string>();
      set.add(row.product_id);
      baskets.set(row.sale_id, set);
    }
    if (!data || data.length < pageSize) break;
  }

  const productCount = new Map<string, number>();
  const pairCount = new Map<string, Map<string, number>>();
  for (const items of baskets.values()) {
    const list = [...items];
    for (const a of list) {
      productCount.set(a, (productCount.get(a) ?? 0) + 1);
      if (list.length > 40) continue; // bulk orders add noise, not signal
      for (const b of list) {
        if (a === b) continue;
        const row = pairCount.get(a) ?? new Map<string, number>();
        row.set(b, (row.get(b) ?? 0) + 1);
        pairCount.set(a, row);
      }
    }
  }
  const value = { baskets, productCount, pairCount, totalBaskets: baskets.size };
  cache.set(cacheKey, { at: Date.now(), value });
  return value;
}

async function productsById(ctx: ApiContext, ids: string[]): Promise<Map<string, ProductRow>> {
  if (ids.length === 0) return new Map();
  const { data, error } = await ctx.admin
    .from("products")
    .select(PRODUCT_COLUMNS)
    .eq("org_id", ctx.orgId)
    .is("archived_at", null)
    .in("id", ids.slice(0, 500));
  if (error) throw error;
  return new Map((data as ProductRow[]).map((p) => [p.id, p]));
}

function readLimit(q: URLSearchParams) {
  return num(Object.fromEntries(q.entries()), "limit", { min: 1, max: 50, int: true }) ?? 10;
}

const summarize = (p: ProductRow) => {
  const m = mapProduct(p);
  return { id: m.id, sku: m.sku, name: m.name, sellPrice: m.sellPrice, imageUrl: m.imageUrl, qtyAvailable: m.qtyAvailable, stockStatus: m.stockStatus };
};

function scorePairs(stats: Baskets, seeds: string[], exclude: Set<string>) {
  const scores = new Map<string, { together: number; confidence: number; lift: number }>();
  for (const seed of seeds) {
    const row = stats.pairCount.get(seed);
    const seedCount = stats.productCount.get(seed) ?? 0;
    if (!row || seedCount === 0) continue;
    for (const [other, together] of row) {
      if (exclude.has(other) || together < 2) continue;
      const confidence = together / seedCount;
      const support = (stats.productCount.get(other) ?? 0) / Math.max(1, stats.totalBaskets);
      const lift = support > 0 ? confidence / support : 0;
      const prev = scores.get(other);
      if (!prev || confidence * Math.log1p(lift) > prev.confidence * Math.log1p(prev.lift)) {
        scores.set(other, { together: (prev?.together ?? 0) + together, confidence, lift });
      }
    }
  }
  return [...scores.entries()].sort((a, b) => b[1].confidence * Math.log1p(b[1].lift) - a[1].confidence * Math.log1p(a[1].lift));
}

export const recommendationsService: ServiceModule = {
  key: "recommendations",
  routes: [
    {
      method: "GET",
      path: "/bought-together/:product",
      summary: "Frequently bought together",
      description: "Products most often in the same sale as this one (last 180 days), ranked by confidence × lift, in stock only.",
      query: { limit: "1–50, default 10" },
      async handler(ctx) {
        const product = await findProduct(ctx, ctx.params.product);
        const stats = await loadBaskets(ctx);
        const ranked = scorePairs(stats, [product.id], new Set([product.id]));
        const lookup = await productsById(ctx, ranked.slice(0, 100).map(([id]) => id));
        const limit = readLimit(ctx.query);
        const items = ranked
          .filter(([id]) => lookup.get(id)?.is_active && (lookup.get(id)?.qty_on_hand ?? 0) > 0)
          .slice(0, limit)
          .map(([id, s]) => ({ ...summarize(lookup.get(id)!), boughtTogether: s.together, confidence: Math.round(s.confidence * 1000) / 1000, lift: Math.round(s.lift * 100) / 100 }));
        return { product: summarize(product), basketsAnalysed: stats.totalBaskets, items };
      },
    },
    {
      method: "POST",
      path: "/cart",
      summary: "Recommendations for a cart",
      description: "Pass the products in a customer's cart; get add-on suggestions that aren't already in it.",
      body: { products: ["SKU-001", "SKU-014"], limit: 6 },
      async handler(ctx) {
        const body = await ctx.json();
        const refs = Array.isArray(body.products) ? body.products.filter((x: unknown): x is string => typeof x === "string") : [];
        if (refs.length === 0 || refs.length > 50) throw validationError("'products' must list 1 to 50 product IDs, SKUs or barcodes.");
        const cart = await Promise.all(refs.map((r: string) => findProduct(ctx, r)));
        const ids = cart.map((p) => p.id);
        const stats = await loadBaskets(ctx);
        const ranked = scorePairs(stats, ids, new Set(ids));
        const lookup = await productsById(ctx, ranked.slice(0, 100).map(([id]) => id));
        const limit = num(body, "limit", { min: 1, max: 50, int: true }) ?? 6;
        let items = ranked
          .filter(([id]) => lookup.get(id)?.is_active && (lookup.get(id)?.qty_on_hand ?? 0) > 0)
          .slice(0, limit)
          .map(([id, s]) => ({ ...summarize(lookup.get(id)!), reason: "bought_together", confidence: Math.round(s.confidence * 1000) / 1000 }));
        if (items.length < limit) {
          // Top up with best sellers from the cart's categories.
          const categories = [...new Set(cart.map((p) => p.category_id).filter(Boolean))] as string[];
          const exclude = new Set([...ids, ...items.map((i) => i.id)]);
          const fill = await trending(ctx, 30, limit * 3, categories.length ? categories : undefined);
          items = items.concat(fill.filter((f) => !exclude.has(f.id)).slice(0, limit - items.length).map((f) => ({ ...f, reason: "popular_in_category", confidence: 0 })));
        }
        return { cart: cart.map(summarize), items };
      },
    },
    {
      method: "GET",
      path: "/similar/:product",
      summary: "Similar products",
      description: "Same category, closest price, in stock.",
      query: { limit: "1–50, default 10" },
      async handler(ctx) {
        const product = await findProduct(ctx, ctx.params.product);
        let q = ctx.admin
          .from("products")
          .select(PRODUCT_COLUMNS)
          .eq("org_id", ctx.orgId)
          .is("archived_at", null)
          .eq("is_active", true)
          .gt("qty_on_hand", 0)
          .neq("id", product.id)
          .limit(300);
        if (product.category_id) q = q.eq("category_id", product.category_id);
        const { data, error } = await q;
        if (error) throw error;
        const price = Number(product.sell_price) || 1;
        const items = (data as ProductRow[])
          .map((p) => ({ p, distance: Math.abs(Math.log((Number(p.sell_price) || 1) / price)) + (p.brand && p.brand === product.brand ? -0.2 : 0) }))
          .sort((a, b) => a.distance - b.distance)
          .slice(0, readLimit(ctx.query))
          .map(({ p }) => summarize(p));
        return { product: summarize(product), items };
      },
    },
    {
      method: "GET",
      path: "/trending",
      summary: "Trending and best-selling products",
      query: { days: "Look-back window, default 30", limit: "1–50, default 10", categoryId: "Optional category filter" },
      async handler(ctx) {
        const days = Math.min(365, Math.max(1, Number(ctx.query.get("days")) || 30));
        const categoryId = ctx.query.get("categoryId");
        return { days, items: await trending(ctx, days, readLimit(ctx.query), categoryId ? [categoryId] : undefined) };
      },
    },
  ],
};

async function trending(ctx: ApiContext, days: number, limit: number, categoryIds?: string[]) {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const half = new Date(Date.now() - (days / 2) * 86_400_000).toISOString();
  const units = new Map<string, { total: number; recent: number }>();
  for (let page = 0; page < 30; page++) {
    const { data, error } = await ctx.admin
      .from("stock_movements")
      .select("product_id, qty_delta, created_at")
      .eq("org_id", ctx.orgId)
      .eq("type", "sale")
      .gte("created_at", since)
      .range(page * 1000, page * 1000 + 999);
    if (error) throw error;
    for (const r of data ?? []) {
      const u = units.get(r.product_id) ?? { total: 0, recent: 0 };
      u.total += Math.abs(r.qty_delta);
      if (r.created_at >= half) u.recent += Math.abs(r.qty_delta);
      units.set(r.product_id, u);
    }
    if (!data || data.length < 1000) break;
  }
  const lookup = await productsById(ctx, [...units.keys()]);
  return [...units.entries()]
    .filter(([id]) => {
      const p = lookup.get(id);
      return p && p.is_active && p.qty_on_hand > 0 && (!categoryIds || (p.category_id && categoryIds.includes(p.category_id)));
    })
    .map(([id, u]) => {
      const earlier = u.total - u.recent;
      return { ...summarize(lookup.get(id)!), unitsSold: u.total, momentum: earlier > 0 ? Math.round((u.recent / earlier) * 100) / 100 : null };
    })
    .sort((a, b) => b.unitsSold - a.unitsSold || (b.momentum ?? 0) - (a.momentum ?? 0))
    .slice(0, limit);
}
