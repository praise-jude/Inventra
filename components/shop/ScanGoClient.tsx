"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { Camera, Minus, Plus, Search, Trash2 } from "lucide-react";
import { BarcodeScannerModal } from "@/components/products/BarcodeScannerModal";
import { placeShopOrder } from "@/lib/actions/shop";
import { formatMoney } from "@/lib/currency";
import { matchesCode } from "@/lib/scan-and-go";
import type { ShopInfo, ShopProduct } from "@/lib/shop";

type Notice = { tone: "ok" | "warn"; text: string } | null;
type Cart = Record<string, number>;

// The basket lives in sessionStorage (per shop) so it survives a reload or
// an abandoned payment page; memory is the fallback where storage is blocked.
const CART_EVENT = "scan-go-cart";
const memoryCarts = new Map<string, string>();

function readCart(key: string): string {
  try {
    return sessionStorage.getItem(key) ?? memoryCarts.get(key) ?? "{}";
  } catch {
    return memoryCarts.get(key) ?? "{}";
  }
}

function writeCart(key: string, cart: Cart) {
  const raw = JSON.stringify(cart);
  memoryCarts.set(key, raw);
  try {
    sessionStorage.setItem(key, raw);
  } catch {
    // private mode: memory copy only
  }
  window.dispatchEvent(new Event(CART_EVENT));
}

function subscribeCart(onChange: () => void) {
  window.addEventListener(CART_EVENT, onChange);
  return () => window.removeEventListener(CART_EVENT, onChange);
}

// Customer's in-store screen: scan each item's barcode with the phone
// camera, pay online, then show the exit pass.
export function ScanGoClient({ shop, products }: { shop: ShopInfo; products: ShopProduct[] }) {
  const storageKey = `scan-go:${shop.slug}`;
  const rawCart = useSyncExternalStore(subscribeCart, () => readCart(storageKey), () => "{}");
  const cart = useMemo<Cart>(() => {
    try {
      return JSON.parse(rawCart) as Cart;
    } catch {
      return {};
    }
  }, [rawCart]);
  const [scanning, setScanning] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [q, setQ] = useState("");
  const [paying, setPaying] = useState(false);
  const [form, setForm] = useState({ name: "", phone: "", email: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const money = (n: number) => formatMoney(n, shop.currency);
  const lines = products.filter((p) => cart[p.id]).map((p) => ({ product: p, quantity: cart[p.id] }));
  const count = lines.reduce((s, l) => s + l.quantity, 0);
  const total = lines.reduce((s, l) => s + l.quantity * l.product.price, 0);
  const results = q.trim() ? products.filter((p) => `${p.name} ${p.brand ?? ""}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8) : [];

  function setQty(p: ShopProduct, qty: number) {
    const next = { ...cart };
    if (qty <= 0) delete next[p.id];
    else next[p.id] = Math.min(qty, p.available);
    writeCart(storageKey, next);
  }

  function addOne(p: ShopProduct) {
    const current = cart[p.id] ?? 0;
    if (current >= p.available) {
      setNotice({ tone: "warn", text: `Only ${p.available} ${p.name} in stock.` });
      return;
    }
    setQty(p, current + 1);
    setNotice({ tone: "ok", text: `Added ${p.name} · ${money(p.price)}` });
    if (navigator.vibrate) navigator.vibrate(60);
  }

  function onScanned(code: string) {
    setScanning(false);
    const product = products.find((p) => matchesCode(p, code));
    if (product) addOne(product);
    else setNotice({ tone: "warn", text: "That item isn't available here. Try searching for it, or ask a staff member." });
  }

  async function pay() {
    setBusy(true);
    setError(null);
    const res = await placeShopOrder({
      slug: shop.slug,
      items: lines.map((l) => ({ productId: l.product.id, quantity: l.quantity })),
      ...form,
      method: "paystack",
      inStore: true,
    });
    if (res.ok) {
      writeCart(storageKey, {});
      window.location.assign(res.redirectUrl);
      return;
    }
    setError(res.error);
    setBusy(false);
  }

  const field = "h-11 w-full rounded-[10px] border border-border bg-surface px-3 text-[15px] outline-none focus:border-accent";

  return (
    <div className="mx-auto max-w-md px-4 pb-36 pt-6">
      <header className="mb-5">
        <div className="text-[12px] font-bold uppercase tracking-wide text-accent-text">Scan &amp; Go</div>
        <h1 className="text-[24px] font-extrabold tracking-tight">{shop.name}</h1>
        <p className="mt-1 text-[14px] text-text-2">Scan each item&apos;s barcode, pay on your phone, then show your exit pass at the door.</p>
      </header>

      <button
        onClick={() => {
          setNotice(null);
          setScanning(true);
        }}
        className="flex h-16 w-full items-center justify-center gap-2.5 rounded-2xl bg-accent text-[17px] font-bold text-white shadow-[var(--shadow-sm)]"
      >
        <Camera size={22} aria-hidden="true" /> {count === 0 ? "Scan an item" : "Scan next item"}
      </button>

      {notice && (
        <p role="status" className={`mt-3 rounded-xl px-3 py-2.5 text-[14px] font-medium ${notice.tone === "ok" ? "bg-green-weak text-green" : "bg-amber-weak text-amber"}`}>
          {notice.text}
        </p>
      )}

      <button onClick={() => setSearchOpen((o) => !o)} className="mt-3 flex items-center gap-1.5 text-[13.5px] font-semibold text-text-2">
        <Search size={15} aria-hidden="true" /> {searchOpen ? "Hide search" : "Can't scan? Search instead"}
      </button>
      {searchOpen && (
        <div className="mt-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a product name" aria-label="Search products" className={field} />
          {results.length > 0 && (
            <ul className="mt-2 divide-y divide-border-2 rounded-xl border border-border bg-surface">
              {results.map((p) => (
                <li key={p.id}>
                  <button onClick={() => addOne(p)} className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left text-[14px]">
                    <span>{p.name}</span>
                    <span className="shrink-0 font-semibold">{money(p.price)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <section className="mt-6">
        <h2 className="mb-2 text-[14px] font-bold">Your basket</h2>
        {lines.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-[14px] text-text-2">Nothing scanned yet.</p>
        ) : (
          <ul className="divide-y divide-border-2 rounded-xl border border-border bg-surface">
            {lines.map(({ product: p, quantity }) => (
              <li key={p.id} className="flex items-center gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-semibold">{p.name}</div>
                  <div className="text-[12.5px] text-text-2">
                    {money(p.price)} each · {money(p.price * quantity)}
                  </div>
                </div>
                <div className="flex h-9 items-center rounded-[9px] border border-border">
                  <button aria-label={`Remove one ${p.name}`} onClick={() => setQty(p, quantity - 1)} className="flex h-full w-9 items-center justify-center">
                    {quantity === 1 ? <Trash2 size={15} aria-hidden="true" /> : <Minus size={15} aria-hidden="true" />}
                  </button>
                  <span className="w-6 text-center text-[14px] font-semibold">{quantity}</span>
                  <button aria-label={`Add one ${p.name}`} disabled={quantity >= p.available} onClick={() => setQty(p, quantity + 1)} className="flex h-full w-9 items-center justify-center disabled:opacity-40">
                    <Plus size={15} aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {count > 0 && !paying && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface p-3">
          <button onClick={() => setPaying(true)} className="mx-auto flex h-14 w-full max-w-md items-center justify-between rounded-[12px] bg-accent px-4 text-[16px] font-bold text-white">
            <span>
              {count} item{count === 1 ? "" : "s"}
            </span>
            <span>Pay {money(total)}</span>
          </button>
        </div>
      )}

      {paying && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-[rgba(15,20,32,.5)]" role="dialog" aria-modal="true" aria-labelledby="pay-title">
          <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-surface p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 id="pay-title" className="text-[18px] font-bold">
                Pay {money(total)}
              </h2>
              <button onClick={() => setPaying(false)} className="text-[13px] font-semibold text-text-2">
                Back
              </button>
            </div>
            <p className="mb-3 text-[13px] text-text-2">Your receipt and exit pass appear right after payment.</p>
            <div className="flex flex-col gap-2">
              {(
                [
                  ["name", "Your name", "name", "text"],
                  ["phone", "Phone number", "tel", "tel"],
                  ["email", "Email (for your receipt)", "email", "email"],
                ] as const
              ).map(([key, label, auto, type]) => (
                <label key={key} className="text-[12.5px] font-semibold text-text-2">
                  {label}
                  <input type={type} value={form[key]} autoComplete={auto} onChange={(e) => setForm({ ...form, [key]: e.target.value })} className={`${field} mt-1 font-normal text-text`} />
                </label>
              ))}
            </div>
            {error && (
              <p role="alert" className="mt-3 rounded-lg bg-red-weak px-3 py-2 text-[13px] text-red">
                {error}
              </p>
            )}
            <button disabled={busy} onClick={pay} className="mt-4 h-14 w-full rounded-[12px] bg-accent text-[16px] font-bold text-white disabled:opacity-60">
              {busy ? "Please wait…" : `Pay ${money(total)} with card or transfer`}
            </button>
          </div>
        </div>
      )}

      {scanning && <BarcodeScannerModal onDetected={onScanned} onClose={() => setScanning(false)} />}
    </div>
  );
}
