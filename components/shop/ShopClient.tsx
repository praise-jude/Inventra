"use client";

import { useMemo, useRef, useState } from "react";
import { Minus, Plus, Search, ShoppingCart } from "lucide-react";
import { placeShopOrder } from "@/lib/actions/shop";
import { formatMoney } from "@/lib/currency";
import type { ShopInfo, ShopProduct } from "@/lib/shop";
import { PICKUP } from "@/lib/shop-zones";

export function ShopClient({ shop, products }: { shop: ShopInfo; products: ShopProduct[] }) {
  const [cart, setCart] = useState<Record<string, number>>({});
  const [q, setQ] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [checkout, setCheckout] = useState(false);
  const [form, setForm] = useState({ name: "", phone: "", email: "", address: "", note: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [zone, setZone] = useState("");
  // Items still flying into the basket: the badge counts them only when they land.
  const [flying, setFlying] = useState(0);
  const basketRef = useRef<HTMLButtonElement>(null);

  const money = (n: number) => formatMoney(n, shop.currency);
  const categories = useMemo(() => [...new Set(products.map((p) => p.category).filter((c): c is string => !!c))].sort(), [products]);
  const visible = products.filter((p) => (!category || p.category === category) && (!q || `${p.name} ${p.brand ?? ""}`.toLowerCase().includes(q.toLowerCase())));
  const lines = products.filter((p) => cart[p.id]).map((p) => ({ product: p, quantity: cart[p.id] }));
  const count = lines.reduce((s, l) => s + l.quantity, 0);
  const total = lines.reduce((s, l) => s + l.quantity * l.product.price, 0);
  const hasZones = shop.deliveryZones.length > 0;
  const picked = shop.deliveryZones.find((z) => z.name === zone);
  const delivery = picked?.fee ?? 0;
  const grand = total + delivery;
  const badge = Math.max(0, count - flying);

  // Sends a small dot from the tapped button to the basket. Skipped for people who
  // ask their device for less motion; then the count just goes up straight away.
  function flyToBasket(from: HTMLElement) {
    const target = basketRef.current;
    if (!target || typeof target.animate !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const a = from.getBoundingClientRect();
    const b = target.getBoundingClientRect();
    const dot = document.createElement("div");
    dot.className = "pointer-events-none fixed z-[70] h-5 w-5 rounded-full bg-accent shadow-lg";
    dot.style.left = `${a.left + a.width / 2 - 10}px`;
    dot.style.top = `${a.top + a.height / 2 - 10}px`;
    document.body.appendChild(dot);
    setFlying((n) => n + 1);
    const dx = b.left + b.width / 2 - (a.left + a.width / 2);
    const dy = b.top + b.height / 2 - (a.top + a.height / 2);
    const anim = dot.animate(
      [
        { transform: "translate(0, 0) scale(1)", opacity: 1 },
        { transform: `translate(${dx}px, ${dy}px) scale(0.35)`, opacity: 0.9 },
      ],
      { duration: 600, easing: "cubic-bezier(.5, -0.15, .75, 1)", fill: "forwards" },
    );
    const land = () => {
      dot.remove();
      setFlying((n) => Math.max(0, n - 1));
    };
    anim.onfinish = land;
    anim.oncancel = land;
  }

  const setQty = (p: ShopProduct, qty: number) =>
    setCart((c) => {
      const next = { ...c };
      if (qty <= 0) delete next[p.id];
      else next[p.id] = Math.min(qty, p.available);
      return next;
    });

  async function submit(method: "paystack" | "whatsapp") {
    setBusy(true);
    setError(null);
    const res = await placeShopOrder({ slug: shop.slug, items: lines.map((l) => ({ productId: l.product.id, quantity: l.quantity })), ...form, zone: hasZones ? zone : undefined, method });
    if (res.ok) {
      window.location.assign(res.redirectUrl);
      return;
    }
    setError(res.error);
    setBusy(false);
  }

  const field = "h-10 w-full rounded-[9px] border border-border bg-surface px-3 text-[14px] outline-none focus:border-accent";

  return (
    <div className="mx-auto max-w-6xl px-4 pb-28 pt-6 sm:px-6">
      <button
        ref={basketRef}
        type="button"
        onClick={() => count > 0 && setCheckout(true)}
        aria-label={count > 0 ? `Basket, ${badge} item${badge === 1 ? "" : "s"}. Open checkout` : "Basket is empty"}
        className="fixed right-4 top-4 z-40 flex h-12 w-12 items-center justify-center rounded-[14px] border border-border bg-surface shadow-[var(--shadow-sm)]"
      >
        <ShoppingCart size={22} aria-hidden="true" />
        {badge > 0 && (
          <span key={badge} className="basket-bump absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red px-1 text-[11px] font-bold leading-none text-white">
            {badge}
          </span>
        )}
      </button>

      <header className="mb-6 pr-16">
        <h1 className="text-[28px] font-extrabold tracking-tight">{shop.name}</h1>
        {shop.description && <p className="mt-1 max-w-2xl text-[15px] text-text-2">{shop.description}</p>}
        {shop.deliveryNote && <p className="mt-2 text-[13px] text-text-2">{shop.deliveryNote}</p>}
      </header>

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <label className="relative min-w-[220px] flex-1">
          <span className="sr-only">Search products</span>
          <Search size={16} className="absolute left-3 top-3 text-muted" aria-hidden="true" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search products" className={`${field} pl-9`} />
        </label>
        {categories.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {[null, ...categories].map((c) => (
              <button
                key={c ?? "all"}
                onClick={() => setCategory(c)}
                aria-pressed={category === c}
                className={`rounded-full border px-3 py-1.5 text-[13px] font-semibold ${category === c ? "border-accent bg-accent-weak text-accent-text" : "border-border text-text-2"}`}
              >
                {c ?? "All"}
              </button>
            ))}
          </div>
        )}
      </div>

      {visible.length === 0 ? (
        <p className="py-16 text-center text-text-2">No products found.</p>
      ) : (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
          {visible.map((p) => {
            const inCart = cart[p.id] ?? 0;
            return (
              <article key={p.id} className="flex flex-col overflow-hidden rounded-2xl border border-border bg-surface">
                <div className="flex aspect-square items-center justify-center bg-hover">
                  {p.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.imageUrl} alt={p.name} loading="lazy" className="h-full w-full object-cover" />
                  ) : (
                    <span className="text-[34px] font-bold text-faint" aria-hidden="true">
                      {p.name[0]}
                    </span>
                  )}
                </div>
                <div className="flex flex-1 flex-col p-3">
                  <h2 className="text-[14px] font-semibold leading-snug">{p.name}</h2>
                  {p.brand && <div className="text-[12px] text-muted">{p.brand}</div>}
                  <div className="mt-1 flex-1 text-[15px] font-bold">{money(p.price)}</div>
                  {p.available <= 5 && <div className="text-[12px] font-semibold text-amber">Only {p.available} left</div>}
                  {inCart === 0 ? (
                    <button
                      onClick={(e) => {
                        setQty(p, 1);
                        flyToBasket(e.currentTarget);
                      }}
                      className="mt-2 h-9 rounded-[9px] bg-accent text-[13px] font-semibold text-white"
                    >
                      Add to cart
                    </button>
                  ) : (
                    <div className="mt-2 flex h-9 items-center justify-between rounded-[9px] border border-border">
                      <button aria-label={`Remove one ${p.name}`} onClick={() => setQty(p, inCart - 1)} className="flex h-full w-9 items-center justify-center">
                        <Minus size={15} aria-hidden="true" />
                      </button>
                      <span className="text-[14px] font-semibold">{inCart}</span>
                      <button aria-label={`Add one ${p.name}`} disabled={inCart >= p.available}
                        onClick={(e) => {
                          setQty(p, inCart + 1);
                          flyToBasket(e.currentTarget);
                        }} className="flex h-full w-9 items-center justify-center disabled:opacity-40">
                        <Plus size={15} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {count > 0 && !checkout && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface p-3">
          <button onClick={() => setCheckout(true)} className="mx-auto flex h-12 w-full max-w-md items-center justify-between rounded-[10px] bg-accent px-4 text-[15px] font-semibold text-white">
            <span className="flex items-center gap-2">
              <ShoppingCart size={18} aria-hidden="true" /> {count} item{count === 1 ? "" : "s"}
            </span>
            <span>{money(total)} · Checkout</span>
          </button>
        </div>
      )}

      {checkout && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-[rgba(15,20,32,.5)] sm:items-center" role="dialog" aria-modal="true" aria-labelledby="checkout-title">
          <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-surface p-5 sm:rounded-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h2 id="checkout-title" className="text-[18px] font-bold">
                Checkout
              </h2>
              <button onClick={() => setCheckout(false)} className="text-[13px] font-semibold text-text-2">
                Back
              </button>
            </div>
            <ul className="mb-3 divide-y divide-border-2 rounded-xl border border-border text-[13.5px]">
              {lines.map((l) => (
                <li key={l.product.id} className="flex justify-between gap-3 px-3 py-2">
                  <span>
                    {l.quantity} × {l.product.name}
                  </span>
                  <span className="font-semibold">{money(l.quantity * l.product.price)}</span>
                </li>
              ))}
              {picked && (
                <li className="flex justify-between gap-3 px-3 py-2">
                  <span>Delivery to {picked.name}</span>
                  <span className="font-semibold">{delivery > 0 ? money(delivery) : "Free"}</span>
                </li>
              )}
              <li className="flex justify-between px-3 py-2 text-[15px] font-bold">
                <span>Total</span>
                <span>{money(grand)}</span>
              </li>
            </ul>
            <div className="flex flex-col gap-2">
              {hasZones && (
                <label className="text-[12.5px] font-semibold text-text-2">
                  Where should we deliver?
                  <select value={zone} onChange={(e) => setZone(e.target.value)} className={`${field} mt-1 font-normal text-text`}>
                    <option value="">Choose your area</option>
                    {shop.deliveryZones.map((z) => (
                      <option key={z.name} value={z.name}>
                        {z.name} · {z.fee > 0 ? money(z.fee) : "free"}
                      </option>
                    ))}
                    <option value={PICKUP}>I&apos;ll pick up in store · free</option>
                  </select>
                </label>
              )}
              {(
                [
                  ["name", "Your name", "name"],
                  ["phone", "Phone number", "tel"],
                  ["email", shop.canPayOnline ? "Email (needed to pay online)" : "Email (optional)", "email"],
                  ["address", "Delivery address", "street-address"],
                ] as const
              )
                .filter(([key]) => key !== "address" || zone !== PICKUP)
                .map(([key, label, auto]) => (
                <label key={key} className="text-[12.5px] font-semibold text-text-2">
                  {label}
                  <input value={form[key]} autoComplete={auto} onChange={(e) => setForm({ ...form, [key]: e.target.value })} className={`${field} mt-1 font-normal text-text`} />
                </label>
              ))}
              <label className="text-[12.5px] font-semibold text-text-2">
                Note (optional)
                <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className={`${field} mt-1 font-normal text-text`} />
              </label>
            </div>
            {error && (
              <p role="alert" className="mt-3 rounded-lg bg-red-weak px-3 py-2 text-[13px] text-red">
                {error}
              </p>
            )}
            <div className="mt-4 flex flex-col gap-2">
              {shop.canPayOnline && (
                <button disabled={busy} onClick={() => submit("paystack")} className="h-12 rounded-[10px] bg-accent text-[15px] font-semibold text-white disabled:opacity-60">
                  {busy ? "Please wait…" : `Pay ${money(grand)} online`}
                </button>
              )}
              {shop.whatsappPhone && (
                <button disabled={busy} onClick={() => submit("whatsapp")} className="h-12 rounded-[10px] border border-border text-[15px] font-semibold disabled:opacity-60">
                  Order on WhatsApp
                </button>
              )}
              {!shop.canPayOnline && !shop.whatsappPhone && <p className="text-center text-[13px] text-text-2">This shop isn&apos;t taking orders yet.</p>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
