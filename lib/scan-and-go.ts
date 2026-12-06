// Scan & Go: customers in a physical shop scan products with their own
// phone, pay online, and show an exit pass at the door. These orders are
// ordinary shop_orders told apart by their reference prefix, so the feature
// needs no schema change. Shared by server and client code.

export const SCAN_AND_GO_PREFIX = "SG-";

export function isScanAndGo(reference: string): boolean {
  return reference.startsWith(SCAN_AND_GO_PREFIX);
}

// A scanned code matches a product's barcode exactly, or its SKU ignoring
// case (shops often print SKU labels themselves).
export function matchesCode(product: { barcode: string | null; sku: string | null }, code: string): boolean {
  const c = code.trim();
  if (!c) return false;
  return product.barcode === c || (!!product.sku && product.sku.toUpperCase() === c.toUpperCase());
}
