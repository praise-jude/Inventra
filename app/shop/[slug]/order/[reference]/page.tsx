import Link from "next/link";
import { notFound } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { getShopBySlug } from "@/lib/shop";
import { applyShopPayment } from "@/lib/api-platform/billing";
import { paystackKeyFor, verifyTransaction } from "@/lib/api-platform/providers/paystack-api";
import { formatMoney } from "@/lib/currency";
import { isScanAndGo } from "@/lib/scan-and-go";
import { ExitPassLive } from "@/components/shop/ExitPassLive";

export const dynamic = "force-dynamic";

// Customer's order confirmation. The unguessable reference is the access
// key. Paystack is asked directly, so the redirect itself proves nothing;
// the webhook applies the same payment and whichever runs first wins.
export default async function ShopOrderPage({ params }: { params: Promise<{ slug: string; reference: string }> }) {
  const { slug, reference } = await params;
  const shop = await getShopBySlug(slug);
  if (!shop) notFound();

  const admin = createAdminClient();
  const select = "id, status, total, payment_method, items, paid_at";
  let { data: order } = await admin.from("shop_orders").select(select).eq("org_id", shop.orgId).eq("reference", reference).maybeSingle();
  if (!order) notFound();

  if (order.status === "pending" && order.payment_method === "paystack") {
    const key = paystackKeyFor("live");
    const tx = key ? await verifyTransaction(key, reference).catch(() => null) : null;
    if (tx?.status === "success") {
      await applyShopPayment(admin, reference, tx.amount);
      ({ data: order } = await admin.from("shop_orders").select(select).eq("id", order.id).single());
    }
  }
  if (!order) notFound();

  const paid = order.status === "paid" || order.status === "fulfilled";
  const items = order.items as { name: string; quantity: number; unitPrice: number }[];
  const money = (n: number) => formatMoney(n, shop.currency);
  const scanAndGo = isScanAndGo(reference);
  const itemCount = items.reduce((s, i) => s + i.quantity, 0);

  if (scanAndGo && paid) {
    const collected = order.status === "fulfilled";
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg p-4 text-text">
        <main className="w-full max-w-md">
          <div className={`rounded-2xl p-6 text-center text-white ${collected ? "bg-[#64748b]" : "bg-[#15803d]"}`}>
            <div className="text-[13px] font-bold uppercase tracking-[0.2em] text-white/80">{collected ? "Checked out" : "Exit pass"}</div>
            <div className="mt-2 text-[56px] leading-none" aria-hidden="true">
              {collected ? "✔" : "✅"}
            </div>
            <h1 className="mt-2 text-[26px] font-extrabold">{collected ? "Goods collected" : "PAID"}</h1>
            <div className="mt-1 text-[15px] text-white/90">{shop.name}</div>
            <div className="mt-4 rounded-xl bg-white/15 px-3 py-2 font-mono text-[24px] font-bold tracking-wider">{reference.slice(-6)}</div>
            <div className="mt-1 text-[12.5px] text-white/80">
              {itemCount} item{itemCount === 1 ? "" : "s"} · {money(Number(order.total))}
              {order.paid_at ? ` · paid ${new Date(order.paid_at).toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit" })}` : ""}
            </div>
            {!collected && <ExitPassLive />}
          </div>
          <p className="mt-3 text-center text-[13.5px] text-text-2">
            {collected ? "This pass has already been used. Thank you for shopping with us!" : "Show this screen to staff at the exit. Keep it open: the clock shows it's live."}
          </p>
          <ul className="mt-4 divide-y divide-border-2 rounded-2xl border border-border bg-surface px-4 text-[14px]">
            {items.map((i) => (
              <li key={i.name} className="flex justify-between gap-3 py-2">
                <span>
                  {i.quantity} × {i.name}
                </span>
                <span>{money(i.quantity * i.unitPrice)}</span>
              </li>
            ))}
            <li className="flex justify-between py-2 font-bold">
              <span>Total</span>
              <span>{money(Number(order.total))}</span>
            </li>
          </ul>
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-bg p-4 text-text">
      <main className="w-full max-w-md rounded-2xl border border-border bg-surface p-6 shadow-[var(--shadow-sm)]">
        <h1 className={`text-[22px] font-bold ${paid ? "text-green" : order.status === "cancelled" ? "text-red" : "text-amber"}`}>
          {paid ? "Thank you! Payment received" : order.status === "cancelled" ? "Order cancelled" : "Order received, awaiting payment"}
        </h1>
        <p className="mt-1 text-[13.5px] text-text-2">
          {shop.name} · Order {reference}
        </p>
        <ul className="mt-4 divide-y divide-border-2 text-[14px]">
          {items.map((i) => (
            <li key={i.name} className="flex justify-between gap-3 py-2">
              <span>
                {i.quantity} × {i.name}
              </span>
              <span>{money(i.quantity * i.unitPrice)}</span>
            </li>
          ))}
          <li className="flex justify-between py-2 font-bold">
            <span>Total</span>
            <span>{money(Number(order.total))}</span>
          </li>
        </ul>
        <Link href={`/shop/${slug}${scanAndGo ? "/scan" : ""}`} className="mt-5 flex h-11 items-center justify-center rounded-[10px] bg-accent text-[14px] font-semibold text-white">
          {scanAndGo ? "Back to Scan & Go" : "Back to shop"}
        </Link>
      </main>
    </div>
  );
}
