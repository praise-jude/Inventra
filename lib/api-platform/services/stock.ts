import "server-only";
import { validationError, type ServiceModule } from "@/lib/api-platform/types";
import { dateRange, num, oneOf, pagination, reqNum, reqStr, round2, str } from "@/lib/api-platform/validate";
import { PRODUCT_COLUMNS, escapeLike, findProduct, mapProduct, sandboxNote, type ProductRow } from "@/lib/api-platform/services/shared";

// API movement types map onto the app's own movement_type enum and the
// stock_movements_apply trigger keeps products.qty_on_hand in sync — the
// same path the in-app Adjustments screen uses.
const ADJUST_TYPES = ["received", "adjustment", "return", "expired", "damaged", "count_correction", "loss"] as const;
type AdjustType = (typeof ADJUST_TYPES)[number];

function toMovement(type: AdjustType, quantity: number): { type: string; adjustment_type: string | null; qty_delta: number } {
  switch (type) {
    case "received":
      return { type: "received", adjustment_type: null, qty_delta: Math.abs(quantity) };
    case "return":
      return { type: "return", adjustment_type: null, qty_delta: Math.abs(quantity) };
    case "expired":
      return { type: "expired", adjustment_type: "expired", qty_delta: -Math.abs(quantity) };
    case "damaged":
    case "loss":
      return { type: "adjustment", adjustment_type: type, qty_delta: -Math.abs(quantity) };
    case "count_correction":
      return { type: "adjustment", adjustment_type: "count_correction", qty_delta: quantity };
    default:
      return { type: "adjustment", adjustment_type: quantity >= 0 ? "increase" : "decrease", qty_delta: quantity };
  }
}

export const stockService: ServiceModule = {
  key: "stock",
  routes: [
    {
      method: "GET",
      path: "/levels",
      summary: "List stock levels",
      query: { status: "in_stock | low_stock | out_of_stock", warehouseId: "uuid", search: "name, SKU or barcode", limit: "1–100", offset: "0+" },
      async handler(ctx) {
        const { limit, offset } = pagination(ctx.query);
        let q = ctx.admin
          .from("products")
          .select(PRODUCT_COLUMNS, { count: "exact" })
          .eq("org_id", ctx.orgId)
          .is("archived_at", null)
          .order("name")
          .range(offset, offset + limit - 1);
        const warehouseId = ctx.query.get("warehouseId");
        if (warehouseId) q = q.eq("warehouse_id", warehouseId);
        const search = ctx.query.get("search")?.trim();
        if (search) {
          const s = escapeLike(search).replace(/[,()]/g, " ");
          q = q.or(`name.ilike.%${s}%,sku.ilike.%${s}%,barcode.ilike.%${s}%`);
        }
        const status = ctx.query.get("status");
        if (status) q = q.eq("status", oneOf({ status }, "status", ["in_stock", "low_stock", "out_of_stock"] as const));
        const { data, error, count } = await q;
        if (error) throw error;
        return { items: (data as ProductRow[]).map(mapProduct), pagination: { limit, offset, total: count ?? 0 } };
      },
    },
    {
      method: "GET",
      path: "/levels/:product",
      summary: "Get one product's stock level",
      description: "':product' accepts a product ID, SKU or barcode.",
      async handler(ctx) {
        return mapProduct(await findProduct(ctx, ctx.params.product));
      },
    },
    {
      method: "GET",
      path: "/alerts",
      summary: "Products at or below their reorder level",
      async handler(ctx) {
        const { data, error } = await ctx.admin
          .from("products")
          .select(PRODUCT_COLUMNS)
          .eq("org_id", ctx.orgId)
          .is("archived_at", null)
          .eq("is_active", true)
          .in("status", ["low_stock", "out_of_stock"])
          .order("qty_on_hand")
          .limit(1000);
        if (error) throw error;
        const items = (data as ProductRow[])
          .map((p) => ({ ...mapProduct(p), shortfall: Math.max(0, p.reorder_level - p.qty_on_hand) }));
        return {
          outOfStock: items.filter((p) => p.stockStatus === "out_of_stock").length,
          lowStock: items.filter((p) => p.stockStatus === "low_stock").length,
          items,
        };
      },
    },
    {
      method: "POST",
      path: "/adjustments",
      summary: "Create a stock movement (receive, adjust, return, write off)",
      description:
        "type: received | return (add stock), expired | damaged | loss (remove stock), adjustment (signed quantity), count_correction (signed). Stock can't go below zero.",
      body: { product: "SKU-001", type: "received", quantity: 24, unitCost: 1500, reason: "PO-1043 delivered" },
      async handler(ctx) {
        const body = await ctx.json();
        const product = await findProduct(ctx, reqStr(body, "product", { max: 200 }));
        const type = oneOf(body, "type", ADJUST_TYPES);
        const quantity = reqNum(body, "quantity", { int: true, min: -1_000_000, max: 1_000_000 });
        if (quantity === 0) throw validationError("'quantity' can't be zero.");
        const unitCost = num(body, "unitCost", { min: 0 });
        const reason = str(body, "reason", { max: 500 }) ?? `API ${type}`;
        const movement = toMovement(type, quantity);
        const newQty = product.qty_on_hand + movement.qty_delta;
        if (newQty < 0) {
          throw validationError(`This would take ${product.sku} below zero (on hand: ${product.qty_on_hand}).`);
        }
        const preview = {
          productId: product.id,
          sku: product.sku,
          movementType: movement.type,
          adjustmentType: movement.adjustment_type,
          quantityChange: movement.qty_delta,
          qtyBefore: product.qty_on_hand,
          qtyAfter: newQty,
        };
        if (ctx.sandbox) return { ...preview, ...sandboxNote(ctx, "the stock movement") };

        const { data, error } = await ctx.admin
          .from("stock_movements")
          .insert({
            org_id: ctx.orgId,
            product_id: product.id,
            warehouse_id: product.warehouse_id,
            type: movement.type,
            adjustment_type: movement.adjustment_type,
            qty_delta: movement.qty_delta,
            unit_price: unitCost ?? null,
            reason,
            notes: `via API (${ctx.requestId})`,
          })
          .select("id, created_at")
          .single();
        if (error) throw error;
        return { id: data.id, createdAt: data.created_at, ...preview };
      },
    },
    {
      method: "GET",
      path: "/movements",
      summary: "List stock movements",
      query: { product: "ID, SKU or barcode", type: "received | sale | adjustment | transfer | return | expired", from: "YYYY-MM-DD", to: "YYYY-MM-DD" },
      async handler(ctx) {
        const { limit, offset } = pagination(ctx.query);
        const { fromIso, toIso } = dateRange(ctx.query, 90);
        let q = ctx.admin
          .from("stock_movements")
          .select("id, product_id, warehouse_id, type, adjustment_type, qty_delta, unit_price, reason, sale_id, created_at, products(sku, name)", { count: "exact" })
          .eq("org_id", ctx.orgId)
          .gte("created_at", fromIso)
          .lte("created_at", toIso)
          .order("created_at", { ascending: false })
          .range(offset, offset + limit - 1);
        const productRef = ctx.query.get("product");
        if (productRef) q = q.eq("product_id", (await findProduct(ctx, productRef)).id);
        const type = ctx.query.get("type");
        if (type) q = q.eq("type", type);
        const { data, error, count } = await q;
        if (error) throw error;
        return {
          items: (data ?? []).map((m: Record<string, any>) => ({
            id: m.id,
            productId: m.product_id,
            sku: m.products?.sku ?? null,
            productName: m.products?.name ?? null,
            warehouseId: m.warehouse_id,
            type: m.type,
            adjustmentType: m.adjustment_type,
            quantityChange: m.qty_delta,
            unitPrice: m.unit_price === null ? null : Number(m.unit_price),
            reason: m.reason,
            saleId: m.sale_id,
            createdAt: m.created_at,
          })),
          pagination: { limit, offset, total: count ?? 0 },
        };
      },
    },
    {
      method: "GET",
      path: "/valuation",
      summary: "Inventory value at cost and retail, by category",
      async handler(ctx) {
        const [{ data: products, error }, { data: categories }] = await Promise.all([
          ctx.admin.from("products").select("qty_on_hand, cost_price, sell_price, category_id").eq("org_id", ctx.orgId).is("archived_at", null).limit(20000),
          ctx.admin.from("categories").select("id, name").eq("org_id", ctx.orgId),
        ]);
        if (error) throw error;
        const names = new Map((categories ?? []).map((c) => [c.id, c.name]));
        const byCat = new Map<string, { category: string; units: number; costValue: number; retailValue: number; products: number }>();
        let units = 0, cost = 0, retail = 0;
        for (const p of products ?? []) {
          const qty = Math.max(0, p.qty_on_hand);
          const key = p.category_id ?? "uncategorized";
          const row = byCat.get(key) ?? { category: names.get(p.category_id) ?? "Uncategorized", units: 0, costValue: 0, retailValue: 0, products: 0 };
          row.units += qty;
          row.costValue += qty * Number(p.cost_price);
          row.retailValue += qty * Number(p.sell_price);
          row.products += 1;
          byCat.set(key, row);
          units += qty;
          cost += qty * Number(p.cost_price);
          retail += qty * Number(p.sell_price);
        }
        return {
          totalUnits: units,
          costValue: round2(cost),
          retailValue: round2(retail),
          potentialGrossProfit: round2(retail - cost),
          byCategory: [...byCat.values()]
            .map((r) => ({ ...r, costValue: round2(r.costValue), retailValue: round2(r.retailValue) }))
            .sort((a, b) => b.costValue - a.costValue),
        };
      },
    },
  ],
};
