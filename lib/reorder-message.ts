export { whatsappLink } from "@/lib/whatsapp";

// Enough to cover about two weeks of recent sales on top of the reorder
// level, never less than topping back up to twice the reorder level, minus
// whatever is already on order. Always at least 1.
export function suggestQuantity(p: { qtyOnHand: number; reorderLevel: number; soldLast30: number; onOrder: number }): number {
  const twoWeeks = Math.ceil((p.soldLast30 / 30) * 14);
  const target = Math.max(p.reorderLevel * 2, p.reorderLevel + twoWeeks);
  return Math.max(1, target - Math.max(0, p.qtyOnHand) - p.onOrder);
}

export function buildOrderMessage(o: {
  supplierContact: string;
  businessName: string;
  reference: string;
  deliverTo: string;
  items: { name: string; unit: string; quantity: number }[];
  note?: string;
}): string {
  const unit = (u: string, q: number) => (u && u !== "each" ? ` ${u}${q === 1 ? "" : "s"}` : "");
  const lines = o.items.map((i) => `• ${i.quantity}${unit(i.unit, i.quantity)} x ${i.name}`);
  return [
    `Hello ${o.supplierContact}, this is ${o.businessName}.`,
    `Please supply the following (order ${o.reference}):`,
    ...lines,
    `Deliver to: ${o.deliverTo}`,
    ...(o.note?.trim() ? [`Note: ${o.note.trim()}`] : []),
    "Kindly confirm the price and delivery date. Thank you!",
  ].join("\n");
}
