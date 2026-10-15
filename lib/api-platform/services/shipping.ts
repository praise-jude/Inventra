import "server-only";
import crypto from "node:crypto";
import { ApiError, notFound, validationError, type ApiContext, type ServiceModule } from "@/lib/api-platform/types";
import { arr, email, isUuid, num, obj, oneOf, pagination, reqNum, reqStr, round2, str } from "@/lib/api-platform/validate";
import { WALLET_PRICES } from "@/lib/api-platform/plans";
import { createLabel, fetchRates, packageCategories, shipbubbleKey, trackShipments, validateAddress, type Party } from "@/lib/api-platform/providers/shipbubble";

// Rate quotes are free; booking charges the org's wallet the courier's
// price plus our label fee. Quotes are cached on our side so a client
// can't book at a price it never saw.

function readParty(body: Record<string, unknown>, field: string): Party {
  const p = obj(body, field, { required: true });
  const phone = reqStr(p, "phone", { max: 20 });
  return {
    name: reqStr(p, "name", { max: 120 }),
    email: email(p, "email", { required: true })!,
    phone,
    address: reqStr(p, "address", { min: 10, max: 300 }),
  };
}

function readParcel(body: Record<string, unknown>) {
  const items = arr<Record<string, unknown>>(body, "items", { required: true, min: 1, max: 50 }).map((it) => ({
    name: reqStr(it, "name", { max: 120 }),
    description: str(it, "description", { max: 200 }) ?? reqStr(it, "name", { max: 120 }),
    unit_weight: reqNum(it, "weightKg", { min: 0.01, max: 500 }),
    unit_amount: reqNum(it, "value", { min: 0 }),
    quantity: num(it, "quantity", { min: 1, max: 1000, int: true }) ?? 1,
  }));
  const dims = obj(body, "dimensions");
  return {
    items,
    dimension: {
      length: num(dims, "lengthCm", { min: 1, max: 300 }) ?? 30,
      width: num(dims, "widthCm", { min: 1, max: 300 }) ?? 20,
      height: num(dims, "heightCm", { min: 1, max: 300 }) ?? 15,
    },
  };
}

function nextBusinessDay(): string {
  // Couriers book same-day pickups only before 6pm WAT.
  const now = new Date(Date.now() + 3_600_000);
  const d = new Date(now);
  if (now.getUTCHours() >= 18) d.setUTCDate(d.getUTCDate() + 1);
  while (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

// Sandbox couriers: priced from weight and a crude intra/inter-state guess.
function simulatedRates(from: Party, to: Party, items: { unit_weight: number; quantity: number }[]) {
  const weight = items.reduce((s, i) => s + i.unit_weight * i.quantity, 0);
  const lagos = (a: string) => /lagos/i.test(a);
  const interstate = lagos(from.address) !== lagos(to.address);
  const base = interstate ? 3500 : 1800;
  const mk = (id: string, name: string, mult: number, eta: string) => ({
    courierId: id,
    courierName: name,
    serviceCode: `${id}-standard`,
    price: Math.round((base + weight * (interstate ? 450 : 250)) * mult),
    eta,
  });
  return [
    mk("kwik", "Kwik Delivery", interstate ? 1.6 : 0.9, interstate ? "2 - 4 working days" : "Same day"),
    mk("gig", "GIG Logistics", 1, interstate ? "2 - 3 working days" : "1 working day"),
    mk("dhl", "DHL Express", 2.1, "1 - 2 working days"),
    mk("sendbox", "Sendbox", 1.15, interstate ? "3 - 5 working days" : "1 - 2 working days"),
  ];
}

interface Quote {
  token: string;
  provider: "shipbubble" | "sandbox";
  from: Party;
  to: Party;
  couriers: { courierId: string; courierName: string; serviceCode: string; price: number; eta: string }[];
  expiresAt: number;
}

// Quotes are stored as 'quoted' shipment rows (in-memory caching wouldn't
// survive across serverless instances); booking flips the same row.
async function saveQuote(ctx: ApiContext, q: Quote) {
  const { data, error } = await ctx.admin
    .from("shipments")
    .insert({
      org_id: ctx.orgId,
      environment: ctx.environment,
      provider: q.provider,
      status: "quoted",
      ship_from: { ...q.from, quote: { token: q.token, couriers: q.couriers, expiresAt: q.expiresAt } },
      ship_to: q.to,
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id as string;
}

function mapShipment(s: Record<string, any>) {
  const from = { ...(s.ship_from ?? {}) };
  delete from.quote;
  return {
    id: s.id,
    status: s.status,
    provider: s.provider,
    providerOrderId: s.provider_order_id,
    courier: s.courier,
    trackingUrl: s.tracking_url,
    charged: s.charged_amount === null ? null : Number(s.charged_amount),
    from,
    to: s.ship_to,
    reference: s.reference,
    createdAt: s.created_at,
    updatedAt: s.updated_at,
  };
}

async function findShipment(ctx: ApiContext, id: string) {
  if (!isUuid(id)) throw notFound("Shipment");
  const { data } = await ctx.admin.from("shipments").select("*").eq("org_id", ctx.orgId).eq("environment", ctx.environment).eq("id", id).maybeSingle();
  if (!data) throw notFound("Shipment");
  return data as Record<string, any>;
}

export const shippingService: ServiceModule = {
  key: "shipping",
  routes: [
    {
      method: "POST",
      path: "/rates",
      summary: "Get courier rates for a parcel",
      description: "Returns a quoteId and courier options with prices (what you'll be charged to book, label fee included). Quotes are valid for 24 hours.",
      body: {
        from: { name: "Ada's Fabrics", email: "ship@adasfabrics.ng", phone: "08031234567", address: "12 Allen Avenue, Ikeja, Lagos, Nigeria" },
        to: { name: "Chinedu Eze", email: "chinedu@example.com", phone: "08091234567", address: "5 Ogui Road, Enugu, Enugu State, Nigeria" },
        items: [{ name: "Ankara fabric (6 yards)", weightKg: 1.2, value: 18000, quantity: 2 }],
        dimensions: { lengthCm: 30, widthCm: 25, heightCm: 10 },
      },
      async handler(ctx) {
        const body = await ctx.json();
        const from = readParty(body, "from");
        const to = readParty(body, "to");
        const parcel = readParcel(body);
        const key = shipbubbleKey(ctx.environment);
        const fee = WALLET_PRICES.shipping_label_fee;
        let quote: Quote;
        if (!key) {
          if (!ctx.sandbox) throw new ApiError(503, "provider_not_configured", "Shipping is not available yet. Contact support.");
          quote = {
            token: `sbx_${crypto.randomBytes(8).toString("hex")}`,
            provider: "sandbox",
            from,
            to,
            couriers: simulatedRates(from, to, parcel.items).map((c) => ({ ...c, price: c.price + fee })),
            expiresAt: Date.now() + 86_400_000,
          };
        } else {
          const [senderCode, receiverCode, categories] = await Promise.all([validateAddress(key, from), validateAddress(key, to), packageCategories(key)]);
          const categoryName = str(body, "category", { max: 60 });
          const category = categories.find((c) => categoryName && c.category.toLowerCase() === categoryName.toLowerCase()) ?? categories.find((c) => /fashion|accessor|general|other/i.test(c.category)) ?? categories[0];
          const rates = await fetchRates(key, {
            senderCode,
            receiverCode,
            pickupDate: nextBusinessDay(),
            categoryId: category.category_id,
            items: parcel.items,
            dimension: parcel.dimension,
            serviceType: oneOf(body, "serviceType", ["pickup", "dropoff"] as const, "pickup"),
          });
          quote = {
            token: rates.request_token,
            provider: "shipbubble",
            from,
            to,
            couriers: rates.couriers.map((c) => ({ courierId: String(c.courier_id), courierName: c.courier_name, serviceCode: c.service_code, price: round2(Number(c.total) + fee), eta: c.delivery_eta })),
            expiresAt: Date.now() + 86_400_000,
          };
        }
        if (quote.couriers.length === 0) throw validationError("No courier covers this route. Check both addresses.");
        const quoteId = await saveQuote(ctx, quote);
        const sorted = [...quote.couriers].sort((a, b) => a.price - b.price);
        return { quoteId, currency: "NGN", expiresAt: new Date(quote.expiresAt).toISOString(), couriers: sorted, cheapest: sorted[0], ...(ctx.sandbox ? { sandbox: true } : {}) };
      },
    },
    {
      method: "POST",
      path: "/shipments",
      summary: "Create (book) a shipment from a quote",
      description: "Books the chosen courier and charges your wallet the quoted price.",
      cost: `Courier rate + ₦${WALLET_PRICES.shipping_label_fee}`,
      body: { quoteId: "uuid", courierId: "gig", serviceCode: "gig-standard", reference: "order_8812" },
      async handler(ctx) {
        const body = await ctx.json();
        const row = await findShipment(ctx, reqStr(body, "quoteId", { max: 40 }));
        if (row.status !== "quoted") throw validationError("This quote has already been booked.");
        const q = row.ship_from?.quote as Quote | undefined;
        if (!q || q.expiresAt < Date.now()) throw validationError("This quote has expired. Request new rates.");
        const courierId = reqStr(body, "courierId", { max: 60 });
        const serviceCode = reqStr(body, "serviceCode", { max: 120 });
        const courier = q.couriers.find((c) => c.courierId === courierId && c.serviceCode === serviceCode);
        if (!courier) throw validationError("That courier isn't in this quote.");

        // Claim the quote first so two concurrent bookings can't both run.
        const { data: claimed } = await ctx.admin.from("shipments").update({ status: "booking" }).eq("id", row.id).eq("status", "quoted").select("id").maybeSingle();
        if (!claimed) throw validationError("This quote has already been booked.");

        const cost = await ctx.charge(courier.price, 1, `Shipment via ${courier.courierName}`).catch(async (err) => {
          await ctx.admin.from("shipments").update({ status: "quoted" }).eq("id", row.id);
          throw err;
        });
        let update: Record<string, unknown>;
        if (row.provider === "sandbox") {
          update = { status: "pending", provider_order_id: `SBX-${crypto.randomBytes(5).toString("hex").toUpperCase()}`, courier: courier.courierName, tracking_url: null, rate_amount: courier.price, charged_amount: 0 };
        } else {
          try {
            const label = await createLabel(shipbubbleKey(ctx.environment)!, { requestToken: q.token, serviceCode, courierId });
            update = { status: label.status ?? "pending", provider_order_id: label.order_id, courier: label.courier?.name ?? courier.courierName, tracking_url: label.tracking_url, rate_amount: label.payment?.shipping_fee ?? courier.price, charged_amount: cost };
          } catch (err) {
            await ctx.refund(cost, "Shipment booking failed — refunded");
            await ctx.admin.from("shipments").update({ status: "quoted" }).eq("id", row.id);
            throw err;
          }
        }
        const { data, error } = await ctx.admin
          .from("shipments")
          .update({ ...update, reference: str(body, "reference", { max: 120 }) ?? null, updated_at: new Date().toISOString() })
          .eq("id", row.id)
          .select("*")
          .single();
        if (error) throw error;
        return mapShipment(data);
      },
    },
    {
      method: "GET",
      path: "/shipments/:id",
      summary: "Track a shipment",
      async handler(ctx) {
        const row = await findShipment(ctx, ctx.params.id);
        if (row.provider === "shipbubble" && row.provider_order_id) {
          const key = shipbubbleKey(ctx.environment);
          if (key) {
            const tracked = (await trackShipments(key, [row.provider_order_id]).catch(() => null))?.results?.[0];
            if (tracked) {
              const { data } = await ctx.admin
                .from("shipments")
                .update({ status: tracked.status, tracking_url: tracked.tracking_url ?? row.tracking_url, updated_at: new Date().toISOString() })
                .eq("id", row.id)
                .select("*")
                .single();
              return { ...mapShipment(data ?? row), history: tracked.package_status ?? [], trackingCode: tracked.courier?.tracking_code ?? null };
            }
          }
        }
        return { ...mapShipment(row), history: row.provider === "sandbox" ? [{ status: "Order created", datetime: row.updated_at }] : [] };
      },
    },
    {
      method: "GET",
      path: "/shipments",
      summary: "List shipments",
      async handler(ctx) {
        const { limit, offset } = pagination(ctx.query);
        const { data, error, count } = await ctx.admin
          .from("shipments")
          .select("*", { count: "exact" })
          .eq("org_id", ctx.orgId)
          .eq("environment", ctx.environment)
          .neq("status", "quoted")
          .order("created_at", { ascending: false })
          .range(offset, offset + limit - 1);
        if (error) throw error;
        return { items: (data ?? []).map(mapShipment), pagination: { limit, offset, total: count ?? 0 } };
      },
    },
  ],
};
