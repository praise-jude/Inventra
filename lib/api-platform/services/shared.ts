import "server-only";
import { notFound, type ApiContext } from "@/lib/api-platform/types";
import { isUuid } from "@/lib/api-platform/validate";

export const PRODUCT_COLUMNS =
  "id, sku, barcode, name, description, brand, unit, cost_price, sell_price, reorder_level, qty_on_hand, qty_reserved, status, is_active, image_url, category_id, warehouse_id, supplier_id, updated_at";

export interface ProductRow {
  id: string;
  sku: string;
  barcode: string | null;
  name: string;
  description: string | null;
  brand: string | null;
  unit: string;
  cost_price: number;
  sell_price: number;
  reorder_level: number;
  qty_on_hand: number;
  qty_reserved: number;
  status: string | null;
  is_active: boolean;
  image_url: string | null;
  category_id: string | null;
  warehouse_id: string | null;
  supplier_id: string | null;
  updated_at: string;
}

export function mapProduct(p: ProductRow) {
  const available = Math.max(0, p.qty_on_hand - (p.qty_reserved ?? 0));
  return {
    id: p.id,
    sku: p.sku,
    barcode: p.barcode,
    name: p.name,
    brand: p.brand,
    unit: p.unit,
    costPrice: Number(p.cost_price),
    sellPrice: Number(p.sell_price),
    qtyOnHand: p.qty_on_hand,
    qtyReserved: p.qty_reserved ?? 0,
    qtyAvailable: available,
    reorderLevel: p.reorder_level,
    // products.status is maintained by the app's own thresholds; fall back
    // to a simple reorder-level comparison only if it's ever unset.
    stockStatus: p.status ?? (p.qty_on_hand <= 0 ? "out_of_stock" : p.qty_on_hand <= p.reorder_level ? "low_stock" : "in_stock"),
    isActive: p.is_active,
    imageUrl: p.image_url,
    categoryId: p.category_id,
    warehouseId: p.warehouse_id,
    supplierId: p.supplier_id,
    updatedAt: p.updated_at,
  };
}

// Accepts a product UUID, SKU, or barcode — integrators rarely store our IDs.
export async function findProduct(ctx: ApiContext, ref: string): Promise<ProductRow> {
  const q = ctx.admin.from("products").select(PRODUCT_COLUMNS).eq("org_id", ctx.orgId).is("archived_at", null);
  const { data } = isUuid(ref)
    ? await q.eq("id", ref).maybeSingle<ProductRow>()
    : await q.or(`sku.eq.${quoteFilter(ref)},barcode.eq.${quoteFilter(ref)}`).limit(1).maybeSingle<ProductRow>();
  if (!data) throw notFound(`Product '${ref}'`);
  return data;
}

// PostgREST filter values containing commas/parens/quotes must be quoted.
export function quoteFilter(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export function escapeLike(value: string): string {
  return value.replace(/[%_\\]/g, (c) => `\\${c}`);
}

// Daily units sold per product over a window, from the stock ledger
// (sale movements carry negative qty_delta).
export async function salesByProductDay(
  ctx: ApiContext,
  fromIso: string,
  productIds?: string[],
): Promise<Map<string, Map<string, number>>> {
  const out = new Map<string, Map<string, number>>();
  const pageSize = 1000;
  for (let page = 0; page < 50; page++) {
    let q = ctx.admin
      .from("stock_movements")
      .select("product_id, qty_delta, created_at")
      .eq("org_id", ctx.orgId)
      .eq("type", "sale")
      .gte("created_at", fromIso)
      .order("created_at", { ascending: true })
      .range(page * pageSize, page * pageSize + pageSize - 1);
    if (productIds?.length) q = q.in("product_id", productIds);
    const { data, error } = await q;
    if (error) throw error;
    for (const row of data ?? []) {
      const day = String(row.created_at).slice(0, 10);
      const byDay = out.get(row.product_id) ?? new Map<string, number>();
      byDay.set(day, (byDay.get(day) ?? 0) + Math.abs(row.qty_delta));
      out.set(row.product_id, byDay);
    }
    if (!data || data.length < pageSize) break;
  }
  return out;
}

export function sandboxNote(ctx: ApiContext, what: string) {
  return ctx.sandbox ? { sandbox: true, note: `Sandbox: ${what} was validated but not saved.` } : {};
}
