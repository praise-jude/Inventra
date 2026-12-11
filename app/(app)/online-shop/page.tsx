import { requireAdminProfile } from "@/lib/queries/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { siteUrl } from "@/lib/site-url";
import { parseZones } from "@/lib/shop-zones";
import { OnlineShopClient, type ShopOrderRow, type ShopSettings } from "@/components/shop/OnlineShopClient";

export default async function OnlineShopPage() {
  const { org } = await requireAdminProfile();
  const admin = createAdminClient();
  const [{ data: store }, { data: orders }] = await Promise.all([
    admin.from("storefronts").select("*").eq("org_id", org.id).maybeSingle(),
    admin.from("shop_orders").select("*").eq("org_id", org.id).order("created_at", { ascending: false }).limit(100),
  ]);

  const initial: ShopSettings = {
    slug:
      store?.slug ??
      (store?.display_name ?? org.name)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 50),
    displayName: store?.display_name ?? org.name,
    description: store?.description ?? "",
    whatsappPhone: store?.whatsapp_phone ?? "",
    deliveryNote: store?.delivery_note ?? "",
    deliveryZones: parseZones((store as { delivery_zones?: unknown } | null)?.delivery_zones).map((z) => ({ name: z.name, fee: String(z.fee) })),
    enabled: store?.enabled ?? false,
    bankName: store?.bank_name ?? null,
    accountNumberMasked: store?.account_number_masked ?? null,
    accountName: store?.account_name ?? null,
  };
  const rows: ShopOrderRow[] = (orders ?? []).map((o) => ({
    id: o.id,
    reference: o.reference,
    customerName: o.customer_name,
    customerPhone: o.customer_phone,
    address: o.delivery_address,
    items: o.items,
    total: Number(o.total),
    method: o.payment_method,
    status: o.status,
    createdAt: o.created_at,
  }));

  return (
    <div className="max-w-[860px] animate-fade-up">
      <div className="mb-[18px]">
        <div className="text-[22px] font-bold tracking-tight">Online Shop</div>
        <div className="mt-[3px] text-text-2">Your own shop link. Customers order from your live stock; sales and stock update automatically.</div>
      </div>
      <OnlineShopClient initial={initial} orders={rows} siteUrl={await siteUrl()} currency={org.currency} />
    </div>
  );
}
