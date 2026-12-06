"use server";

import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/queries/session";
import { createSupplyRecord } from "@/lib/actions/supply-records";
import { buildOrderMessage, suggestQuantity, whatsappLink } from "@/lib/reorder-message";
import { userError } from "@/lib/user-error";

export interface ReorderItem {
  productId: string;
  name: string;
  sku: string;
  unit: string;
  qtyOnHand: number;
  reorderLevel: number;
  soldLast30: number;
  onOrder: number;
  suggested: number;
  unitCost: number;
  warehouseId: string | null;
}

export interface ReorderSupplier {
  id: string | null;
  name: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  items: ReorderItem[];
}

const DAY = 86_400_000;

// Low-stock products grouped by supplier, with a suggested quantity from the
// last 30 days of sales. Read through the signed-in session so branch-scoped
// staff only see their own stock (RLS).
export async function getReorderSuggestions(): Promise<{ suppliers: ReorderSupplier[]; warehouses: { id: string; name: string }[] }> {
  await requireProfile();
  const supabase = await createClient();
  const since = new Date(Date.now() - 30 * DAY).toISOString();

  const [{ data: products }, { data: warehouses }] = await Promise.all([
    supabase
      .from("products")
      .select("id, name, sku, unit, qty_on_hand, reorder_level, cost_price, warehouse_id, supplier_id, suppliers(id, name, contact_person, phone, email)")
      .eq("needs_reorder", true)
      .is("archived_at", null)
      .order("qty_on_hand")
      .limit(500),
    supabase.from("warehouses").select("id, name").eq("status", "active").order("name"),
  ]);
  const ids = (products ?? []).map((p) => p.id);
  if (!ids.length) return { suppliers: [], warehouses: warehouses ?? [] };

  const [{ data: sales }, { data: pending }] = await Promise.all([
    supabase.from("stock_movements").select("product_id, qty_delta").eq("type", "sale").gte("created_at", since).in("product_id", ids).limit(20000),
    supabase.from("supply_record_items").select("product_id, quantity, supply_records!inner(status, deleted_at)").in("product_id", ids).eq("supply_records.status", "pending").is("supply_records.deleted_at", null),
  ]);
  const sold = new Map<string, number>();
  for (const s of sales ?? []) sold.set(s.product_id, (sold.get(s.product_id) ?? 0) - Number(s.qty_delta));
  const onOrder = new Map<string, number>();
  for (const p of pending ?? []) onOrder.set(p.product_id, (onOrder.get(p.product_id) ?? 0) + Number(p.quantity));

  const groups = new Map<string, ReorderSupplier>();
  for (const p of products ?? []) {
    const sup = (p as unknown as { suppliers: { id: string; name: string; contact_person: string | null; phone: string | null; email: string | null } | null }).suppliers;
    const key = sup?.id ?? "none";
    if (!groups.has(key)) {
      groups.set(key, { id: sup?.id ?? null, name: sup?.name ?? "No supplier set", contactPerson: sup?.contact_person ?? null, phone: sup?.phone ?? null, email: sup?.email ?? null, items: [] });
    }
    const item = {
      qtyOnHand: Number(p.qty_on_hand),
      reorderLevel: Number(p.reorder_level),
      soldLast30: sold.get(p.id) ?? 0,
      onOrder: onOrder.get(p.id) ?? 0,
    };
    groups.get(key)!.items.push({
      productId: p.id,
      name: p.name,
      sku: p.sku,
      unit: p.unit,
      ...item,
      suggested: suggestQuantity(item),
      unitCost: Number(p.cost_price),
      warehouseId: p.warehouse_id,
    });
  }
  // Suppliers first (most items first); "No supplier set" last.
  const suppliers = [...groups.values()].sort((a, b) => (a.id ? 0 : 1) - (b.id ? 0 : 1) || b.items.length - a.items.length);
  return { suppliers, warehouses: warehouses ?? [] };
}

export interface PlaceReorderInput {
  supplierId: string;
  warehouseId: string;
  items: { productId: string; name: string; unit: string; quantity: number; unitCost: number }[];
  note?: string;
}

// Creates a pending supply record (it adds stock only when marked received,
// as any supply record) and returns the WhatsApp message for the supplier.
export async function placeReorder(input: PlaceReorderInput): Promise<{ recordId: string; reference: string; whatsappUrl: string | null; message: string }> {
  const { org } = await requireProfile();
  const supabase = await createClient();
  const items = input.items.filter((i) => i.quantity > 0);
  if (!items.length) throw userError("Choose at least one product to order.");
  const [{ data: supplier }, { data: warehouse }] = await Promise.all([
    supabase.from("suppliers").select("id, name, contact_person, phone, email").eq("id", input.supplierId).maybeSingle(),
    supabase.from("warehouses").select("id, name, address").eq("id", input.warehouseId).maybeSingle(),
  ]);
  if (!supplier) throw userError("Supplier not found.");
  if (!warehouse) throw userError("Choose where the goods should be delivered.");

  const recordId = await createSupplyRecord({
    supplierId: supplier.id,
    supplierName: supplier.name,
    supplierPhone: supplier.phone ?? undefined,
    supplierEmail: supplier.email ?? undefined,
    warehouseId: warehouse.id,
    dateSupplied: new Date(Date.now() + 3_600_000).toISOString().slice(0, 10),
    notes: ["Reorder sent to supplier.", input.note?.trim()].filter(Boolean).join(" "),
    items: items.map((i) => ({ productId: i.productId, quantity: Math.round(i.quantity), unitCost: Math.max(0, i.unitCost) })),
  });
  const { data: rec } = await supabase.from("supply_records").select("reference_number").eq("id", recordId).single();
  const reference = rec?.reference_number ?? "";

  const message = buildOrderMessage({
    supplierContact: supplier.contact_person || supplier.name,
    businessName: org.name,
    reference,
    deliverTo: [warehouse.name, (warehouse as { address?: string | null }).address].filter(Boolean).join(", "),
    items: items.map((i) => ({ name: i.name, unit: i.unit, quantity: Math.round(i.quantity) })),
    note: input.note,
  });
  return { recordId, reference, message, whatsappUrl: supplier.phone ? whatsappLink(supplier.phone, message) : null };
}
