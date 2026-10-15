import "server-only";
import { conflict, notFound, validationError, type ApiContext, type ServiceModule } from "@/lib/api-platform/types";
import { arr, isUuid, num, obj, pagination, reqStr, round2, str } from "@/lib/api-platform/validate";
import { PRODUCT_COLUMNS, findProduct, type ProductRow } from "@/lib/api-platform/services/shared";

// Outbound: catalogue feeds in each channel's own import format.
// Inbound: marketplace orders pushed in (from a connector, Zapier, or the
// channel's webhook) deduct stock through the same stock ledger as in-app
// sales, idempotently on (channel, externalOrderId).

const CHANNELS = {
  google: { name: "Google Merchant Center", format: "tsv" },
  facebook: { name: "Facebook & Instagram Shops", format: "csv" },
  jumia: { name: "Jumia Seller Center (bulk upload)", format: "csv" },
  konga: { name: "Konga Seller (bulk upload)", format: "csv" },
  shopify: { name: "Shopify (product CSV import)", format: "csv" },
  woocommerce: { name: "WooCommerce (product CSV import)", format: "csv" },
  json: { name: "Generic JSON feed", format: "json" },
} as const;
type Channel = keyof typeof CHANNELS;

function cell(v: unknown, sep: string) {
  const s = v === null || v === undefined ? "" : String(v);
  if (sep === "\t") return s.replace(/[\t\r\n]+/g, " ");
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function table(headers: string[], rows: unknown[][], sep: string) {
  return [headers, ...rows].map((r) => r.map((c) => cell(c, sep)).join(sep)).join("\n");
}

async function catalogue(ctx: ApiContext, includeOutOfStock: boolean) {
  let q = ctx.admin.from("products").select(PRODUCT_COLUMNS).eq("org_id", ctx.orgId).is("archived_at", null).eq("is_active", true).order("name").limit(10000);
  if (!includeOutOfStock) q = q.gt("qty_on_hand", 0);
  const [{ data, error }, { data: cats }, { data: org }] = await Promise.all([
    q,
    ctx.admin.from("categories").select("id, name").eq("org_id", ctx.orgId),
    ctx.admin.from("organizations").select("name, currency").eq("id", ctx.orgId).single(),
  ]);
  if (error) throw error;
  const catName = new Map((cats ?? []).map((c) => [c.id, c.name]));
  return { products: data as ProductRow[], category: (p: ProductRow) => (p.category_id ? catName.get(p.category_id) ?? "" : ""), brandFallback: org?.name ?? "", currency: org?.currency ?? "NGN" };
}

function buildFeed(channel: Channel, c: Awaited<ReturnType<typeof catalogue>>, linkBase: string | undefined) {
  const { products, category, brandFallback, currency } = c;
  const link = (p: ProductRow) => (linkBase ? linkBase.replace("{sku}", encodeURIComponent(p.sku)) : "");
  const avail = (p: ProductRow) => Math.max(0, p.qty_on_hand - (p.qty_reserved ?? 0));
  switch (channel) {
    case "google":
      return table(
        ["id", "title", "description", "availability", "price", "brand", "gtin", "mpn", "condition", "link", "image_link", "product_type"],
        products.map((p) => [p.sku, p.name, p.description ?? p.name, avail(p) > 0 ? "in_stock" : "out_of_stock", `${Number(p.sell_price).toFixed(2)} ${currency}`, p.brand ?? brandFallback, p.barcode ?? "", p.sku, "new", link(p), p.image_url ?? "", category(p)]),
        "\t",
      );
    case "facebook":
      return table(
        ["id", "title", "description", "availability", "condition", "price", "link", "image_link", "brand", "quantity_to_sell_on_facebook", "gtin"],
        products.map((p) => [p.sku, p.name, p.description ?? p.name, avail(p) > 0 ? "in stock" : "out of stock", "new", `${Number(p.sell_price).toFixed(2)} ${currency}`, link(p), p.image_url ?? "", p.brand ?? brandFallback, avail(p), p.barcode ?? ""]),
        ",",
      );
    case "jumia":
      return table(
        ["SellerSku", "Name", "Brand", "PrimaryCategory", "Description", "Price", "Quantity", "ProductId", "MainImage"],
        products.map((p) => [p.sku, p.name, p.brand ?? brandFallback, category(p), p.description ?? p.name, Number(p.sell_price).toFixed(2), avail(p), p.barcode ?? "", p.image_url ?? ""]),
        ",",
      );
    case "konga":
      return table(
        ["sku", "product_name", "brand", "category", "description", "price", "quantity", "barcode", "image_url"],
        products.map((p) => [p.sku, p.name, p.brand ?? brandFallback, category(p), p.description ?? p.name, Number(p.sell_price).toFixed(2), avail(p), p.barcode ?? "", p.image_url ?? ""]),
        ",",
      );
    case "shopify":
      return table(
        ["Handle", "Title", "Body (HTML)", "Vendor", "Product Category", "Type", "Published", "Variant SKU", "Variant Barcode", "Variant Inventory Qty", "Variant Price", "Variant Cost", "Image Src", "Status"],
        products.map((p) => [p.sku.toLowerCase().replace(/[^a-z0-9]+/g, "-"), p.name, p.description ?? "", p.brand ?? brandFallback, "", category(p), "TRUE", p.sku, p.barcode ?? "", avail(p), Number(p.sell_price).toFixed(2), Number(p.cost_price).toFixed(2), p.image_url ?? "", "active"]),
        ",",
      );
    case "woocommerce":
      return table(
        ["SKU", "Name", "Published", "Short description", "Description", "In stock?", "Stock", "Regular price", "Categories", "Images", "Type"],
        products.map((p) => [p.sku, p.name, 1, p.description?.slice(0, 160) ?? "", p.description ?? "", avail(p) > 0 ? 1 : 0, avail(p), Number(p.sell_price).toFixed(2), category(p), p.image_url ?? "", "simple"]),
        ",",
      );
    default:
      return products.map((p) => ({ sku: p.sku, name: p.name, description: p.description, brand: p.brand ?? brandFallback, category: category(p), barcode: p.barcode, price: Number(p.sell_price), currency, quantity: avail(p), imageUrl: p.image_url, link: link(p) || null }));
  }
}

function mapOrder(o: Record<string, any>) {
  return { id: o.id, channel: o.channel, externalOrderId: o.external_order_id, status: o.status, customer: o.customer, items: o.items, total: o.total === null ? null : Number(o.total), currency: o.currency, stockApplied: o.stock_applied, createdAt: o.created_at };
}

export const marketplaceService: ServiceModule = {
  key: "marketplace",
  routes: [
    {
      method: "GET",
      path: "/channels",
      summary: "List supported channels and feed formats",
      async handler() {
        return Object.entries(CHANNELS).map(([key, c]) => ({ channel: key, name: c.name, format: c.format, feedPath: `/api/v1/marketplace/feeds/${key}` }));
      },
    },
    {
      method: "GET",
      path: "/feeds/:channel",
      summary: "Download a product feed for a channel",
      description: "Feed in the channel's own import format. Point the channel's scheduled fetch at this URL with your API key, or download and upload it. linkTemplate builds product URLs, e.g. https://shop.ng/p/{sku}.",
      query: { includeOutOfStock: "true to include zero-stock items", linkTemplate: "Product URL with {sku} placeholder" },
      async handler(ctx) {
        const channel = ctx.params.channel as Channel;
        if (!(channel in CHANNELS)) throw notFound(`Channel '${ctx.params.channel}'`);
        const linkTemplate = ctx.query.get("linkTemplate") ?? undefined;
        if (linkTemplate && !/^https?:\/\/.+\{sku\}/.test(linkTemplate)) throw validationError("'linkTemplate' must be an http(s) URL containing {sku}.");
        const feed = buildFeed(channel, await catalogue(ctx, ctx.query.get("includeOutOfStock") === "true"), linkTemplate);
        if (Array.isArray(feed)) return { channel, count: feed.length, items: feed };
        const format = CHANNELS[channel].format;
        return new Response(feed, {
          headers: {
            "Content-Type": format === "tsv" ? "text/tab-separated-values; charset=utf-8" : "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="${channel}-feed.${format}"`,
          },
        });
      },
    },
    {
      method: "POST",
      path: "/orders",
      summary: "Create (import) a marketplace order",
      description: "Deducts stock for each line by SKU or barcode. Idempotent: re-sending the same channel + externalOrderId returns the original order. Sandbox orders never change stock.",
      body: {
        channel: "jumia",
        externalOrderId: "JUM-334190",
        customer: { name: "Bola Ade", phone: "08051234567", city: "Ibadan" },
        items: [{ sku: "SKU-001", quantity: 2, unitPrice: 12500 }],
        total: 25000,
      },
      async handler(ctx) {
        const body = await ctx.json();
        const channel = reqStr(body, "channel", { max: 40 }).toLowerCase();
        if (!/^[a-z0-9_-]+$/.test(channel)) throw validationError("'channel' may only contain lowercase letters, numbers, - and _.");
        const externalOrderId = reqStr(body, "externalOrderId", { max: 120 });
        const { data: existing } = await ctx.admin
          .from("marketplace_orders")
          .select("*")
          .eq("org_id", ctx.orgId)
          .eq("environment", ctx.environment)
          .eq("channel", channel)
          .eq("external_order_id", externalOrderId)
          .maybeSingle();
        if (existing) return { ...mapOrder(existing), duplicate: true };

        const lines = arr<Record<string, unknown>>(body, "items", { required: true, min: 1, max: 200 });
        const resolved = [];
        for (const [i, line] of lines.entries()) {
          const ref = str(line, "sku", { max: 200 }) ?? str(line, "barcode", { max: 200 });
          if (!ref) throw validationError(`items[${i}] needs a 'sku' or 'barcode'.`);
          const quantity = num(line, "quantity", { required: true, min: 1, max: 100000, int: true })!;
          const product = await findProduct(ctx, ref);
          resolved.push({ product, quantity, unitPrice: num(line, "unitPrice", { min: 0 }) ?? Number(product.sell_price) });
        }
        const short = resolved.filter((r) => r.product.qty_on_hand < r.quantity);
        if (short.length && body.allowBackorder !== true) {
          throw validationError("Not enough stock for some items. Pass allowBackorder: true to import anyway.", short.map((s) => ({ sku: s.product.sku, onHand: s.product.qty_on_hand, ordered: s.quantity })));
        }
        const items = resolved.map((r) => ({ productId: r.product.id, sku: r.product.sku, name: r.product.name, quantity: r.quantity, unitPrice: r.unitPrice }));
        const total = num(body, "total", { min: 0 }) ?? round2(items.reduce((s, i) => s + i.quantity * i.unitPrice, 0));
        const { data: order, error } = await ctx.admin
          .from("marketplace_orders")
          .insert({ org_id: ctx.orgId, environment: ctx.environment, channel, external_order_id: externalOrderId, customer: obj(body, "customer"), items, total, currency: (str(body, "currency", { max: 3 }) ?? "NGN").toUpperCase() })
          .select("*")
          .single();
        if (error) {
          if (error.code === "23505") throw conflict("This order is being imported by another request.");
          throw error;
        }
        if (!ctx.sandbox) {
          const { error: moveErr } = await ctx.admin.from("stock_movements").insert(
            resolved.map((r) => ({
              org_id: ctx.orgId,
              product_id: r.product.id,
              warehouse_id: r.product.warehouse_id,
              type: "sale",
              qty_delta: -r.quantity,
              unit_price: r.unitPrice,
              reason: `${channel} order ${externalOrderId}`,
              notes: `marketplace:${channel}:${order.id}`,
            })),
          );
          if (moveErr) {
            await ctx.admin.from("marketplace_orders").delete().eq("id", order.id);
            throw moveErr;
          }
          await ctx.admin.from("marketplace_orders").update({ stock_applied: true }).eq("id", order.id);
          order.stock_applied = true;
        }
        return mapOrder(order);
      },
    },
    {
      method: "GET",
      path: "/orders",
      summary: "List imported orders",
      query: { channel: "Filter by channel", limit: "1–100", offset: "0+" },
      async handler(ctx) {
        const { limit, offset } = pagination(ctx.query);
        let q = ctx.admin
          .from("marketplace_orders")
          .select("*", { count: "exact" })
          .eq("org_id", ctx.orgId)
          .eq("environment", ctx.environment)
          .order("created_at", { ascending: false })
          .range(offset, offset + limit - 1);
        const channel = ctx.query.get("channel");
        if (channel) q = q.eq("channel", channel);
        const { data, error, count } = await q;
        if (error) throw error;
        return { items: (data ?? []).map(mapOrder), pagination: { limit, offset, total: count ?? 0 } };
      },
    },
    {
      method: "POST",
      path: "/orders/:id/cancel",
      summary: "Cancel an imported order and restock it",
      async handler(ctx) {
        if (!isUuid(ctx.params.id)) throw notFound("Order");
        const { data: order } = await ctx.admin
          .from("marketplace_orders")
          .update({ status: "cancelled" })
          .eq("org_id", ctx.orgId)
          .eq("environment", ctx.environment)
          .eq("id", ctx.params.id)
          .eq("status", "open")
          .select("*")
          .maybeSingle();
        if (!order) throw notFound("Open order");
        if (order.stock_applied) {
          const items = order.items as { productId: string; quantity: number; unitPrice: number }[];
          const { data: products } = await ctx.admin.from("products").select("id, warehouse_id").in("id", items.map((i) => i.productId));
          const wh = new Map((products ?? []).map((p) => [p.id, p.warehouse_id]));
          const { error } = await ctx.admin.from("stock_movements").insert(
            items.filter((i) => wh.has(i.productId)).map((i) => ({
              org_id: ctx.orgId,
              product_id: i.productId,
              warehouse_id: wh.get(i.productId),
              type: "return",
              qty_delta: i.quantity,
              unit_price: i.unitPrice,
              reason: `${order.channel} order ${order.external_order_id} cancelled`,
              notes: `marketplace:${order.channel}:${order.id}`,
            })),
          );
          if (error) throw error;
        }
        return mapOrder(order);
      },
    },
  ],
};
