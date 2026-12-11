"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/app/ToastProvider";
import { connectShopBank, listShopBanks, saveDeliveryZones, saveStorefront, updateShopOrder } from "@/lib/actions/shop";
import { formatMoney } from "@/lib/currency";
import { isScanAndGo } from "@/lib/scan-and-go";
import { ScanGoSign } from "@/components/shop/ScanGoSign";
import { ShopLinkSign } from "@/components/shop/ShopLinkSign";
import { errorMessage } from "@/lib/user-error";

export interface ShopSettings {
  slug: string;
  displayName: string;
  description: string;
  whatsappPhone: string;
  deliveryNote: string;
  deliveryZones: { name: string; fee: string }[];
  enabled: boolean;
  bankName: string | null;
  accountNumberMasked: string | null;
  accountName: string | null;
}

export interface ShopOrderRow {
  id: string;
  reference: string;
  customerName: string;
  customerPhone: string;
  address: string | null;
  items: { name: string; quantity: number }[];
  total: number;
  method: string;
  status: string;
  createdAt: string;
}

const STATUS_STYLE: Record<string, string> = {
  pending: "bg-amber-weak text-amber",
  paid: "bg-green-weak text-green",
  fulfilled: "bg-accent-weak text-accent-text",
  cancelled: "bg-red-weak text-red",
};

export function OnlineShopClient({ initial, orders, siteUrl, currency }: { initial: ShopSettings; orders: ShopOrderRow[]; siteUrl: string; currency: string }) {
  const router = useRouter();
  const flash = useToast();
  const [s, setS] = useState(initial);
  const [saved, setSaved] = useState(!!initial.bankName || !!initial.slug);
  const [busy, setBusy] = useState(false);
  const [banks, setBanks] = useState<{ name: string; code: string }[]>([]);
  const [bankCode, setBankCode] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [find, setFind] = useState("");

  const link = `${siteUrl}/shop/${s.slug}`;
  const needle = find.trim().toUpperCase();
  // Door staff type the code from a customer's exit pass (its last 6 characters).
  const shownOrders = needle ? orders.filter((o) => o.reference.toUpperCase().includes(needle) || o.customerName.toUpperCase().includes(needle)) : orders;
  const field = "h-9 w-full rounded-[8px] border border-border bg-surface px-2.5 text-[13px] outline-none focus:border-accent";

  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    try {
      const res = await fn();
      // Actions return { error } for problems the user can fix: production
      // builds hide the text of thrown errors.
      if (res && typeof res === "object" && "error" in res && typeof res.error === "string") throw new Error(res.error);
      flash(ok);
      router.refresh();
      return true;
    } catch (err) {
      flash(errorMessage(err, "Something went wrong."));
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-2xl border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
        <h2 className="mb-3 text-[14px] font-bold">Shop details</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-[12px] font-semibold text-muted">
            Shop name
            <input value={s.displayName} onChange={(e) => setS({ ...s, displayName: e.target.value })} className={`${field} mt-1`} />
          </label>
          <label className="text-[12px] font-semibold text-muted">
            Shop link
            <input
              value={s.slug}
              onChange={(e) => setS({ ...s, slug: e.target.value.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "") })}
              placeholder="e.g. mama-ngozi-stores"
              className={`${field} mt-1`}
            />
            <span className="mt-1 block text-[11.5px] font-normal">
              {s.slug ? <>Your shop: {siteUrl}/shop/<b>{s.slug}</b></> : "Small letters, numbers and hyphens only."}
            </span>
          </label>
          <label className="text-[12px] font-semibold text-muted">
            WhatsApp number for orders
            <input value={s.whatsappPhone} onChange={(e) => setS({ ...s, whatsappPhone: e.target.value })} placeholder="08031234567" className={`${field} mt-1`} />
          </label>
          <label className="text-[12px] font-semibold text-muted">
            Delivery note
            <input value={s.deliveryNote} onChange={(e) => setS({ ...s, deliveryNote: e.target.value })} placeholder="Delivery within Lagos in 24 hours" className={`${field} mt-1`} />
          </label>
          <div className="sm:col-span-2">
            <div className="text-[12px] font-semibold text-muted">Delivery areas and prices</div>
            <p className="mt-0.5 text-[12px] text-text-2">Add the places you deliver to and what delivery costs there. Customers pick their area at checkout and the price is added to their order. Leave empty if you don&apos;t charge for delivery.</p>
            {s.deliveryZones.map((z, i) => (
              <div key={i} className="mt-2 flex gap-2">
                <input value={z.name} onChange={(e) => setS({ ...s, deliveryZones: s.deliveryZones.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} placeholder="Wuse, Abuja" aria-label="Delivery area" className={field} />
                <input value={z.fee} inputMode="decimal" onChange={(e) => setS({ ...s, deliveryZones: s.deliveryZones.map((x, j) => (j === i ? { ...x, fee: e.target.value.replace(/[^0-9.]/g, "") } : x)) })} placeholder="1500" aria-label="Delivery price" className={`${field} max-w-[110px]`} />
                <button type="button" onClick={() => setS({ ...s, deliveryZones: s.deliveryZones.filter((_, j) => j !== i) })} className="px-2 text-[12.5px] font-semibold text-red">
                  Remove
                </button>
              </div>
            ))}
            <div className="mt-2 flex gap-3">
              {s.deliveryZones.length < 20 && (
                <button type="button" onClick={() => setS({ ...s, deliveryZones: [...s.deliveryZones, { name: "", fee: "" }] })} className="text-[12.5px] font-semibold text-accent-text">
                  + Add area
                </button>
              )}
              <button type="button" disabled={busy} onClick={() => run(() => saveDeliveryZones({ zones: s.deliveryZones.map((z) => ({ name: z.name, fee: z.fee === "" ? 0 : Number(z.fee) })) }), "Delivery areas saved.")} className="text-[12.5px] font-semibold text-accent-text disabled:opacity-60">
                Save delivery areas
              </button>
            </div>
          </div>
          <label className="text-[12px] font-semibold text-muted sm:col-span-2">
            About your shop
            <input value={s.description} onChange={(e) => setS({ ...s, description: e.target.value })} className={`${field} mt-1`} />
          </label>
        </div>
        <label className="mt-3 flex items-center gap-2 text-[13px] font-semibold">
          <input type="checkbox" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} className="accent-[var(--accent)]" />
          Shop is open to customers
        </label>
        <button
          disabled={busy}
          onClick={async () => {
            if (await run(() => saveStorefront(s), "Shop saved.")) setSaved(true);
          }}
          className="mt-3 h-9 rounded-[8px] bg-accent px-4 text-[13px] font-semibold text-white disabled:opacity-60"
        >
          Save
        </button>
        {s.enabled && s.slug && saved && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-accent-weak px-3 py-2 text-[13px]">
            <a href={link} target="_blank" rel="noreferrer" className="break-all font-semibold text-accent-text">
              {link}
            </a>
            <button
              onClick={() => {
                navigator.clipboard.writeText(link);
                flash("Link copied.");
              }}
              className="text-[12.5px] font-semibold"
            >
              Copy
            </button>
            <a href={`https://wa.me/?text=${encodeURIComponent(`Shop with us online: ${link}`)}`} target="_blank" rel="noreferrer" className="text-[12.5px] font-semibold">
              Share on WhatsApp
            </a>
          </div>
        )}
        {s.enabled && s.slug && saved && <ShopLinkSign link={link} shopName={s.displayName} />}
      </section>

      <section className="rounded-2xl border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
        <h2 className="text-[14px] font-bold">Get paid online</h2>
        <p className="mb-3 mt-1 text-[12.5px] text-text-2">Card and bank transfer payments go straight to your bank account. A 0.5% fee (max ₦1,000) plus Paystack&apos;s fee is taken per order.</p>
        {initial.bankName ? (
          <div className="text-[13px]">
            Connected: <strong>{initial.accountName}</strong> · {initial.bankName} {initial.accountNumberMasked}
          </div>
        ) : banks.length === 0 ? (
          <button
            disabled={busy || !saved}
            onClick={() => run(async () => setBanks(await listShopBanks()), "Choose your bank.")}
            className="h-9 rounded-[8px] border border-border px-3 text-[13px] font-semibold disabled:opacity-50"
          >
            Connect bank account
          </button>
        ) : (
          <div className="flex flex-wrap gap-2">
            <select aria-label="Bank" value={bankCode} onChange={(e) => setBankCode(e.target.value)} className={`${field} max-w-[240px]`}>
              <option value="">Choose bank</option>
              {banks.map((b) => (
                <option key={`${b.code}-${b.name}`} value={b.code}>
                  {b.name}
                </option>
              ))}
            </select>
            <input aria-label="Account number" value={accountNumber} onChange={(e) => setAccountNumber(e.target.value.replace(/\D/g, ""))} maxLength={10} placeholder="10-digit account number" className={`${field} max-w-[200px]`} />
            <button
              disabled={busy || !bankCode || accountNumber.length !== 10}
              onClick={() => run(() => connectShopBank({ bankCode, accountNumber }), "Bank account connected.")}
              className="h-9 rounded-[8px] bg-accent px-3 text-[13px] font-semibold text-white disabled:opacity-50"
            >
              Connect
            </button>
          </div>
        )}
      </section>

      {initial.slug && <ScanGoSign link={`${link}/scan`} shopName={s.displayName} canPayOnline={!!initial.bankName} />}

      <section className="rounded-2xl border border-border bg-surface shadow-[var(--shadow-sm)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-2 px-5 py-3">
          <h2 className="text-[14px] font-bold">Orders</h2>
          {orders.length > 0 && (
            <input
              value={find}
              onChange={(e) => setFind(e.target.value)}
              placeholder="Find by pass code or name"
              aria-label="Find an order"
              className={`${field} max-w-[220px]`}
            />
          )}
        </div>
        {orders.length === 0 ? (
          <p className="px-5 py-8 text-center text-[13px] text-muted">No orders yet. Share your shop link to get started.</p>
        ) : (
          <ul className="divide-y divide-border-2">
            {shownOrders.map((o) => (
              <li key={o.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3 text-[13px]">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 font-semibold">
                    {o.customerName}
                    <span className={`rounded-[6px] px-1.5 py-px text-[10.5px] font-bold uppercase ${STATUS_STYLE[o.status]}`}>{o.status}</span>
                  </div>
                  <div className="text-text-2">{o.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}</div>
                  {o.address && <div className="text-text-2">{o.address}</div>}
                  <div className="text-[11.5px] text-muted">
                    {o.reference} · {new Date(o.createdAt).toLocaleString()} · {isScanAndGo(o.reference) ? "Scan & Go (in shop)" : o.method === "paystack" ? "Online" : "WhatsApp"}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-bold">{formatMoney(o.total, currency)}</span>
                  <a href={`https://wa.me/${o.customerPhone}`} target="_blank" rel="noreferrer" className="font-semibold text-accent-text">
                    WhatsApp
                  </a>
                  {o.status === "pending" && (
                    <>
                      <button disabled={busy} onClick={() => window.confirm("Mark as paid? This records a sale and reduces stock.") && run(() => updateShopOrder(o.id, "mark_paid"), "Order marked paid.")} className="font-semibold text-green">
                        Mark paid
                      </button>
                      <button disabled={busy} onClick={() => run(() => updateShopOrder(o.id, "cancel"), "Order cancelled.")} className="font-semibold text-red">
                        Cancel
                      </button>
                    </>
                  )}
                  {o.status === "paid" && (
                    <button disabled={busy} onClick={() => run(() => updateShopOrder(o.id, "fulfil"), isScanAndGo(o.reference) ? "Exit pass marked used." : "Order fulfilled.")} className="font-semibold text-accent-text">
                      {isScanAndGo(o.reference) ? "Handed over" : "Mark delivered"}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
