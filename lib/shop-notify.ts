import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { formatMoney } from "@/lib/currency";
import { createNotification } from "@/lib/notifications-service";
import { sendOwnerEmail, sendShopReceiptEmail } from "@/lib/email";

type Admin = ReturnType<typeof createAdminClient>;
type Line = { name: string; quantity: number; unitPrice: number };

// Runs once when a shop order has just been paid online: the owner and admins are told straight away (bell,
// phone alert and email) so an order is never left waiting, and the customer gets a receipt if they gave an email.
// Never throws: a failed message must not undo a payment that already went through.
export async function notifyShopOrderPaid(admin: Admin, orderId: string): Promise<void> {
  try {
    const { data: o } = await admin
      .from("shop_orders")
      .select("id, org_id, reference, customer_name, customer_phone, customer_email, delivery_address, items, total")
      .eq("id", orderId)
      .maybeSingle();
    if (!o) return;
    const [{ data: shop }, { data: org }, { data: staff }] = await Promise.all([
      admin.from("storefronts").select("display_name, whatsapp_phone, delivery_note").eq("org_id", o.org_id).maybeSingle(),
      admin.from("organizations").select("currency").eq("id", o.org_id).maybeSingle(),
      admin.from("profiles").select("id, email").eq("org_id", o.org_id).in("role", ["owner", "admin"]).eq("status", "active"),
    ]);
    const currency = org?.currency ?? "NGN";
    const total = formatMoney(Number(o.total), currency);
    const items = (Array.isArray(o.items) ? o.items : []) as Line[];
    const lines = items.map((i) => `${i.quantity} x ${i.name} (${formatMoney(i.quantity * i.unitPrice, currency)})`);
    const title = `🛒 New paid order ${o.reference}: ${total}`;
    const detail = [
      `${o.customer_name}, ${o.customer_phone}`,
      ...lines,
      o.delivery_address === "Pick-up in store" ? "Customer will pick up in store" : o.delivery_address ? `Deliver to: ${o.delivery_address}` : "In-store order",
      "",
      "Open Online Shop in Inventra to mark it as delivered.",
    ];
    await Promise.all([
      ...(staff ?? []).flatMap((p) => [
        createNotification(admin, { orgId: o.org_id, userId: p.id, type: "shop_order_paid", title, body: `${o.customer_name} paid ${total}`, entityType: "shop_order", entityId: o.id }),
        p.email ? sendOwnerEmail({ to: p.email, subject: title, title, lines: detail }) : Promise.resolve(),
      ]),
      o.customer_email
        ? sendShopReceiptEmail({ to: o.customer_email, shopName: shop?.display_name ?? "the shop", reference: o.reference, lines, total, delivery: shop?.delivery_note ?? null, contact: shop?.whatsapp_phone ?? null })
        : Promise.resolve(),
    ]);
  } catch (err) {
    console.error("[Inventra] shop order alert failed:", orderId, err);
  }
}
