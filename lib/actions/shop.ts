"use server";

import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdminProfile } from "@/lib/queries/session";
import { logAudit } from "@/lib/actions/audit";
import { checkAndRecordRateLimit } from "@/lib/rate-limit";
import { siteUrl } from "@/lib/site-url";
import { getShopBySlug } from "@/lib/shop";
import { paymentPlatformFee } from "@/lib/api-platform/plans";
import { PICKUP, parseZones, type DeliveryZone } from "@/lib/shop-zones";
import { SHOP_ORDER_PURPOSE } from "@/lib/api-platform/billing";
import { createSubaccount, initializeSplitTransaction, listBanks, paystackKeyFor, resolveAccount } from "@/lib/api-platform/providers/paystack-api";
import { isEmail, maskId, normalizePhone, round2 } from "@/lib/api-platform/validate";
import { SCAN_AND_GO_PREFIX } from "@/lib/scan-and-go";
import { userError } from "@/lib/user-error";

// ---------------------------------------------------------------------------
// Customer checkout (public: no login). Prices and stock always come from
// the database; the browser only says which products and how many.
// ---------------------------------------------------------------------------

export interface PlaceOrderInput {
  slug: string;
  items: { productId: string; quantity: number }[];
  name: string;
  phone: string;
  email?: string;
  address?: string;
  // The delivery area the customer chose (or "pick up"), when the shop has set delivery areas.
  zone?: string;
  note?: string;
  method: "paystack" | "whatsapp";
  // Scan & Go (in the shop): paid online only, no delivery address.
  inStore?: boolean;
}

export type PlaceOrderResult = { ok: true; redirectUrl: string } | { ok: false; error: string };

export async function placeShopOrder(input: PlaceOrderInput): Promise<PlaceOrderResult> {
  const shop = await getShopBySlug(input.slug);
  if (!shop) return { ok: false, error: "This shop isn't available right now." };

  const name = input.name?.trim().slice(0, 120);
  const phone = normalizePhone(input.phone ?? "");
  const email = input.email?.trim().toLowerCase() || undefined;
  if (!name) return { ok: false, error: "Enter your name." };
  if (!phone) return { ok: false, error: "Enter a valid phone number." };
  if (email && !isEmail(email)) return { ok: false, error: "Enter a valid email address." };
  if (input.method === "paystack" && !email) return { ok: false, error: "Enter your email to pay online." };
  if (input.method === "paystack" && !shop.canPayOnline) return { ok: false, error: "Online payment isn't available for this shop." };
  if (input.method === "whatsapp" && !shop.whatsappPhone) return { ok: false, error: "This shop doesn't take WhatsApp orders." };
  if (input.inStore && input.method !== "paystack") return { ok: false, error: "Scan & Go orders are paid online." };

  const lines = (input.items ?? []).filter((i) => Number.isInteger(i.quantity) && i.quantity > 0 && i.quantity <= 999);
  if (lines.length === 0 || lines.length > 50) return { ok: false, error: "Your cart is empty." };

  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0].trim() ?? h.get("x-real-ip") ?? "unknown";
  if (!(await checkAndRecordRateLimit("shop_order", `${input.slug}:${ip}`))) {
    return { ok: false, error: "Too many orders from this network. Please try again in a few minutes." };
  }

  const admin = createAdminClient();
  const { data: products } = await admin
    .from("products")
    .select("id, name, sell_price, qty_on_hand, qty_reserved")
    .eq("org_id", shop.orgId)
    .is("archived_at", null)
    .eq("is_active", true)
    .in("id", lines.map((l) => l.productId));
  const byId = new Map((products ?? []).map((p) => [p.id, p]));

  const items: { productId?: string; name: string; quantity: number; unitPrice: number }[] = [];
  for (const line of lines) {
    const p = byId.get(line.productId);
    if (!p) return { ok: false, error: "An item in your cart is no longer available." };
    const available = Math.max(0, p.qty_on_hand - (p.qty_reserved ?? 0));
    if (line.quantity > available) return { ok: false, error: `Only ${available} of ${p.name} left.` };
    items.push({ productId: p.id, name: p.name, quantity: line.quantity, unitPrice: Number(p.sell_price) });
  }
  if (items.reduce((s, i) => s + i.quantity * i.unitPrice, 0) <= 0) return { ok: false, error: "Your cart is empty." };

  // Delivery is priced here from the shop's own list, never from what the browser sends.
  let deliveryPlace: string | null = null;
  if (!input.inStore && shop.deliveryZones.length) {
    if (input.zone === PICKUP) deliveryPlace = "Pick-up in store";
    else {
      const zone = shop.deliveryZones.find((z) => z.name === input.zone);
      if (!zone) return { ok: false, error: "Choose where we should deliver to, or pick up in store." };
      if (!input.address?.trim()) return { ok: false, error: "Enter your delivery address." };
      deliveryPlace = zone.name;
      if (zone.fee > 0) items.push({ name: `Delivery to ${zone.name}`, quantity: 1, unitPrice: zone.fee });
    }
  }
  const total = round2(items.reduce((s, i) => s + i.quantity * i.unitPrice, 0));

  const reference = `${input.inStore ? SCAN_AND_GO_PREFIX : "SO-"}${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
  const fee = input.method === "paystack" ? paymentPlatformFee(total) : 0;
  const base = await siteUrl();
  const orderUrl = `${base}/shop/${shop.slug}/order/${reference}`;

  const { data: order, error } = await admin
    .from("shop_orders")
    .insert({
      org_id: shop.orgId,
      reference,
      customer_name: name,
      customer_phone: phone,
      customer_email: email ?? null,
      delivery_address: input.inStore ? null : deliveryPlace === "Pick-up in store" ? deliveryPlace : [deliveryPlace, input.address?.trim()].filter(Boolean).join(": ").slice(0, 500) || null,
      note: input.note?.trim().slice(0, 500) || null,
      items,
      total,
      platform_fee: fee,
      payment_method: input.method,
    })
    .select("id")
    .single();
  if (error) return { ok: false, error: "Could not place your order. Please try again." };

  if (input.method === "whatsapp") {
    const lineText = items.map((i) => `${i.quantity} x ${i.name}`).join("\n");
    const text = `Hello ${shop.name}, I'd like to order:\n${lineText}\nTotal: ${total.toLocaleString("en-NG")} ${shop.currency}\nOrder ${reference}\nName: ${name}`;
    return { ok: true, redirectUrl: `https://wa.me/${shop.whatsappPhone}?text=${encodeURIComponent(text)}` };
  }

  try {
    const { data: store } = await admin.from("storefronts").select("subaccount_code").eq("org_id", shop.orgId).single();
    const tx = await initializeSplitTransaction(paystackKeyFor("live")!, {
      email: email!,
      amountKobo: Math.round(total * 100),
      reference,
      callbackUrl: orderUrl,
      subaccount: store!.subaccount_code!,
      platformFeeKobo: Math.round(fee * 100),
      // No org_id key: the subscription webhook treats that as an app renewal.
      metadata: { purpose: SHOP_ORDER_PURPOSE, order_id: order.id },
    });
    return { ok: true, redirectUrl: tx.authorization_url };
  } catch (err) {
    console.error("[Inventra] shop checkout failed:", reference, err);
    await admin.from("shop_orders").update({ status: "cancelled" }).eq("id", order.id);
    return { ok: false, error: "Online payment isn't working right now. Please try again." };
  }
}

// ---------------------------------------------------------------------------
// Owner side (Online Shop page). requireAdminProfile checks every call.
// ---------------------------------------------------------------------------

export interface SaveShopInput {
  slug: string;
  displayName: string;
  description: string;
  whatsappPhone: string;
  deliveryNote: string;
  enabled: boolean;
}

// The shop's delivery areas and prices. Kept apart from the other settings so a problem here never blocks saving the shop.
export async function saveDeliveryZones(input: { zones: { name: string; fee: number | string }[] }): Promise<{ error?: string }> {
  const { org } = await requireAdminProfile();
  const zones: DeliveryZone[] = parseZones(input.zones);
  const { error } = await createAdminClient().from("storefronts").update({ delivery_zones: zones, updated_at: new Date().toISOString() }).eq("org_id", org.id);
  if (error) {
    if (error.code === "42703" || error.code === "PGRST204") return { error: "Delivery areas are not switched on in the database yet. Ask Royalman Cloud to switch them on." };
    return { error: "Could not save your delivery areas. Save your shop first, then try again." };
  }
  revalidatePath("/online-shop");
  return {};
}

export async function saveStorefront(input: SaveShopInput): Promise<{ error?: string }> {
  const { org } = await requireAdminProfile();
  const slug = input.slug.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(slug)) return { error: "Shop link must be 3–50 small letters, numbers or hyphens (-), with no spaces. Example: mama-ngozi-stores" };
  const displayName = input.displayName.trim().slice(0, 120);
  if (!displayName) return { error: "Enter your shop name." };
  const rawPhone = input.whatsappPhone.trim();
  const whatsapp = rawPhone ? normalizePhone(rawPhone) : null;
  if (rawPhone && !whatsapp) return { error: "Enter a valid WhatsApp number." };

  const { error } = await createAdminClient()
    .from("storefronts")
    .upsert({
      org_id: org.id,
      slug,
      display_name: displayName,
      description: input.description.trim().slice(0, 500) || null,
      whatsapp_phone: whatsapp,
      delivery_note: input.deliveryNote.trim().slice(0, 300) || null,
      enabled: input.enabled,
      updated_at: new Date().toISOString(),
    });
  if (error) {
    if (error.code === "23505") return { error: "That shop link is taken. Try another." };
    return { error: "Could not save your shop." };
  }
  revalidatePath("/online-shop");
  return {};
}

export async function listShopBanks() {
  await requireAdminProfile();
  const key = paystackKeyFor("live");
  return key ? listBanks(key) : [];
}

export async function connectShopBank(input: { bankCode: string; accountNumber: string }): Promise<{ accountName: string }> {
  const { profile, org } = await requireAdminProfile();
  if (!/^\d{10}$/.test(input.accountNumber)) throw userError("Account number must be 10 digits.");
  const admin = createAdminClient();
  const { data: store } = await admin.from("storefronts").select("display_name").eq("org_id", org.id).maybeSingle();
  if (!store) throw userError("Save your shop details first.");
  const key = paystackKeyFor("live");
  if (!key) throw userError("Online payment isn't available yet.");

  const resolved = await resolveAccount(key, input.accountNumber, input.bankCode);
  const sub = await createSubaccount(key, { businessName: store.display_name, bankCode: input.bankCode, accountNumber: input.accountNumber, email: profile.email });
  const banks = await listBanks(key);
  const { error } = await admin
    .from("storefronts")
    .update({
      subaccount_code: sub.subaccount_code,
      bank_name: banks.find((b) => b.code === input.bankCode)?.name ?? null,
      account_number_masked: maskId(input.accountNumber, 4),
      account_name: resolved.accountName,
      updated_at: new Date().toISOString(),
    })
    .eq("org_id", org.id);
  if (error) throw userError("Could not save your bank details.");
  await logAudit({
    orgId: org.id,
    actorId: profile.id,
    actorName: `${profile.first_name} ${profile.last_name}`,
    actorRole: profile.role,
    action: "online_shop.bank_connected",
    module: "Settings",
    entityType: "storefront",
    entityId: org.id,
    entityLabel: resolved.accountName,
  });
  revalidatePath("/online-shop");
  return { accountName: resolved.accountName };
}

export async function updateShopOrder(orderId: string, action: "mark_paid" | "fulfil" | "cancel"): Promise<void> {
  const { org } = await requireAdminProfile();
  const admin = createAdminClient();
  const { data: order } = await admin.from("shop_orders").select("id, status").eq("org_id", org.id).eq("id", orderId).maybeSingle();
  if (!order) throw userError("Order not found.");

  if (action === "mark_paid") {
    if (order.status !== "pending") throw userError("Only pending orders can be marked paid.");
    const { error } = await admin.rpc("apply_shop_order", { p_order_id: order.id, p_payment_method: "bank_transfer" });
    if (error) throw userError("Could not record this order.");
  } else if (action === "fulfil") {
    if (order.status !== "paid") throw userError("Only paid orders can be fulfilled.");
    await admin.from("shop_orders").update({ status: "fulfilled" }).eq("id", order.id);
  } else {
    // Paid orders already became sales; reverse those from the Sales page.
    if (order.status !== "pending") throw userError("Only pending orders can be cancelled here.");
    await admin.from("shop_orders").update({ status: "cancelled" }).eq("id", order.id).eq("status", "pending");
  }
  revalidatePath("/online-shop");
}
