import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { isFeatureEnabled } from "@/lib/feature-flags-server";

// Public shop reads. Only customer-safe fields ever leave this module: no
// cost prices, supplier data or internal stock figures beyond availability.

export interface ShopInfo {
  orgId: string;
  slug: string;
  name: string;
  description: string | null;
  whatsappPhone: string | null;
  deliveryNote: string | null;
  currency: string;
  canPayOnline: boolean;
}

export interface ShopProduct {
  id: string;
  name: string;
  description: string | null;
  brand: string | null;
  unit: string;
  price: number;
  imageUrl: string | null;
  category: string | null;
  available: number;
  // Matched against scanned codes in Scan & Go. Product codes printed on
  // packaging, so not sensitive.
  barcode: string | null;
  sku: string | null;
}

export async function getShopBySlug(slug: string): Promise<ShopInfo | null> {
  if (!(await isFeatureEnabled("online_shops"))) return null;
  const admin = createAdminClient();
  const { data: shop } = await admin
    .from("storefronts")
    .select("org_id, slug, enabled, display_name, description, whatsapp_phone, delivery_note, subaccount_code, organizations!inner(currency, deleted_at)")
    .eq("slug", slug)
    .maybeSingle();
  if (!shop?.enabled) return null;
  const org = (Array.isArray(shop.organizations) ? shop.organizations[0] : shop.organizations) as { currency: string; deleted_at: string | null } | undefined;
  if (!org || org.deleted_at) return null;
  return {
    orgId: shop.org_id,
    slug: shop.slug,
    name: shop.display_name,
    description: shop.description,
    whatsappPhone: shop.whatsapp_phone,
    deliveryNote: shop.delivery_note,
    currency: org.currency,
    canPayOnline: !!shop.subaccount_code && org.currency === "NGN" && !!process.env.PAYSTACK_SECRET_KEY,
  };
}

export async function getShopProducts(orgId: string): Promise<ShopProduct[]> {
  const admin = createAdminClient();
  const [{ data: products }, { data: categories }] = await Promise.all([
    admin
      .from("products")
      .select("id, name, description, brand, unit, sell_price, image_url, category_id, qty_on_hand, qty_reserved, barcode, sku")
      .eq("org_id", orgId)
      .is("archived_at", null)
      .eq("is_active", true)
      .gt("sell_price", 0)
      .order("name")
      .limit(500),
    admin.from("categories").select("id, name").eq("org_id", orgId),
  ]);
  const names = new Map((categories ?? []).map((c) => [c.id, c.name]));
  return (products ?? [])
    .map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      brand: p.brand,
      unit: p.unit,
      price: Number(p.sell_price),
      imageUrl: p.image_url,
      category: p.category_id ? names.get(p.category_id) ?? null : null,
      available: Math.max(0, p.qty_on_hand - (p.qty_reserved ?? 0)),
      barcode: p.barcode,
      sku: p.sku,
    }))
    .filter((p) => p.available > 0);
}

export interface PublicOrder {
  reference: string;
  status: string;
  total: number;
  paymentMethod: string;
  items: { name: string; quantity: number; unitPrice: number }[];
}
