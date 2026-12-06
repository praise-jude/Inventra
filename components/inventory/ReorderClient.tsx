"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useWorkspace } from "@/components/app/CurrencyProvider";
import { useToast } from "@/components/app/ToastProvider";
import { Button } from "@/components/ui/Button";
import { placeReorder, type ReorderSupplier } from "@/lib/actions/reorder";
import { errorMessage } from "@/lib/user-error";

interface Line {
  checked: boolean;
  quantity: number;
}

export function ReorderClient({ suppliers, warehouses }: { suppliers: ReorderSupplier[]; warehouses: { id: string; name: string }[] }) {
  if (suppliers.length === 0) {
    return (
      <div className="rounded-2xl border border-border bg-surface px-5 py-10 text-center shadow-[var(--shadow-sm)]">
        <div className="text-[28px]">✅</div>
        <div className="mt-2 text-[15px] font-bold">Nothing needs reordering</div>
        <p className="mt-1 text-[13px] text-muted">Products show up here when their stock falls to their reorder level.</p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[13px] text-text-2">
        Low-stock products, grouped by supplier. Quantities are suggested from the last 30 days of sales, minus anything already on order. Sending creates a
        pending supply record; stock goes up when you mark it received.
      </p>
      {suppliers.map((s) => (
        <SupplierCard key={s.id ?? "none"} supplier={s} warehouses={warehouses} />
      ))}
    </div>
  );
}

function SupplierCard({ supplier, warehouses }: { supplier: ReorderSupplier; warehouses: { id: string; name: string }[] }) {
  const router = useRouter();
  const flash = useToast();
  const { format: formatMoney } = useWorkspace();
  const [lines, setLines] = useState<Record<string, Line>>(() => Object.fromEntries(supplier.items.map((i) => [i.productId, { checked: true, quantity: i.suggested }])));
  const firstWarehouse = supplier.items.find((i) => i.warehouseId)?.warehouseId ?? warehouses[0]?.id ?? "";
  const [warehouseId, setWarehouseId] = useState(firstWarehouse);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ reference: string; recordId: string; message: string; whatsappUrl: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const chosen = supplier.items.filter((i) => lines[i.productId]?.checked && lines[i.productId].quantity > 0);
  const total = chosen.reduce((s, i) => s + lines[i.productId].quantity * i.unitCost, 0);

  async function send() {
    if (!supplier.id) return;
    setBusy(true);
    setError(null);
    // Opened now (inside the tap) so the browser doesn't block it as a pop-up.
    const win = supplier.phone ? window.open("about:blank", "_blank") : null;
    try {
      const res = await placeReorder({
        supplierId: supplier.id,
        warehouseId,
        note,
        items: chosen.map((i) => ({ productId: i.productId, name: i.name, unit: i.unit, quantity: lines[i.productId].quantity, unitCost: i.unitCost })),
      });
      if (win && res.whatsappUrl) win.location.href = res.whatsappUrl;
      else win?.close();
      setDone(res);
      flash(`Order ${res.reference} saved`);
      router.refresh();
    } catch (e) {
      win?.close();
      setError(errorMessage(e, "Could not place the order."));
    } finally {
      setBusy(false);
    }
  }

  const num = "h-8 w-20 rounded-[7px] border border-border bg-surface px-2 text-right text-[13px]";

  return (
    <div className="rounded-2xl border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-[15px] font-bold">{supplier.name}</div>
          <div className="text-[12px] text-muted">
            {supplier.id ? [supplier.contactPerson, supplier.phone ?? "no phone number", supplier.email].filter(Boolean).join(" · ") : "These products have no supplier yet. Set one on each product to reorder in one tap."}
          </div>
        </div>
        {supplier.id && !supplier.phone && (
          <Link href="/inventory/suppliers" className="text-[12.5px] font-semibold text-accent-text">
            Add a WhatsApp number →
          </Link>
        )}
      </div>

      <div className="overflow-x-auto rounded-[10px] border border-border">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="bg-surface-2 text-left text-[11px] font-bold uppercase tracking-[0.04em] text-muted">
              {supplier.id && <th className="w-8 px-3 py-2" />}
              <th className="px-3 py-2">Product</th>
              <th className="px-3 py-2 text-right">In stock</th>
              <th className="px-3 py-2 text-right">Sold (30 days)</th>
              <th className="px-3 py-2 text-right">On order</th>
              <th className="px-3 py-2 text-right">{supplier.id ? "Order" : "Suggested"}</th>
            </tr>
          </thead>
          <tbody>
            {supplier.items.map((i) => {
              const l = lines[i.productId];
              return (
                <tr key={i.productId} className="border-t border-border-2">
                  {supplier.id && (
                    <td className="px-3 py-2">
                      <input
                        type="checkbox"
                        aria-label={`Order ${i.name}`}
                        checked={l.checked}
                        onChange={(e) => setLines({ ...lines, [i.productId]: { ...l, checked: e.target.checked } })}
                      />
                    </td>
                  )}
                  <td className="px-3 py-2">
                    <div className="font-semibold">{i.name}</div>
                    <div className="text-[11px] text-muted">
                      {i.sku} · reorder at {i.reorderLevel}
                    </div>
                  </td>
                  <td className={`px-3 py-2 text-right font-mono ${i.qtyOnHand <= 0 ? "font-bold text-red" : ""}`}>{i.qtyOnHand}</td>
                  <td className="px-3 py-2 text-right font-mono">{i.soldLast30}</td>
                  <td className="px-3 py-2 text-right font-mono">{i.onOrder || "—"}</td>
                  <td className="px-3 py-2 text-right">
                    {supplier.id ? (
                      <input
                        type="number"
                        min={0}
                        aria-label={`Quantity of ${i.name}`}
                        value={l.quantity}
                        onChange={(e) => setLines({ ...lines, [i.productId]: { ...l, quantity: Math.max(0, Math.round(Number(e.target.value) || 0)) } })}
                        className={num}
                      />
                    ) : (
                      <span className="font-mono">{i.suggested}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {supplier.id && !done && (
        <div className="mt-3 flex flex-wrap items-end gap-3">
          {warehouses.length > 0 && (
            <label className="text-[12px] font-semibold text-text-2">
              Deliver to
              <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} className="mt-1 block h-10 rounded-[9px] border border-border bg-surface px-2 text-[13px] font-normal text-text">
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="min-w-[200px] flex-1 text-[12px] font-semibold text-text-2">
            Note to supplier (optional)
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. deliver before Friday" className="mt-1 block h-10 w-full rounded-[9px] border border-border bg-surface px-3 text-[13px] font-normal text-text" />
          </label>
          <div className="ml-auto text-right">
            <div className="text-[12px] text-muted">Estimated cost</div>
            <div className="font-mono text-[15px] font-bold">{formatMoney(total)}</div>
          </div>
          <Button onClick={send} loading={busy} disabled={!chosen.length || !warehouseId}>
            {supplier.phone ? "Send order on WhatsApp" : "Save order"}
          </Button>
        </div>
      )}
      {!warehouses.length && supplier.id && <p className="mt-2 text-[12.5px] text-red">Add a warehouse first: orders need a delivery location.</p>}
      {error && <p className="mt-2 text-[13px] text-red">{error}</p>}

      {done && (
        <div className="mt-3 rounded-xl bg-green-weak p-3 text-[13px]">
          <div className="font-semibold text-green">✓ Order {done.reference} saved as a pending supply record.</div>
          <div className="mt-2 flex flex-wrap gap-2">
            {done.whatsappUrl && (
              <a href={done.whatsappUrl} target="_blank" rel="noopener noreferrer" className="inline-flex h-9 items-center rounded-[9px] bg-[#25D366] px-3 font-semibold text-white">
                Open WhatsApp again
              </a>
            )}
            <Button variant="secondary" onClick={() => navigator.clipboard?.writeText(done.message).then(() => flash("Order message copied"))}>
              Copy order message
            </Button>
            <Link href="/inventory/supply-records" className="inline-flex h-9 items-center px-2 font-semibold text-accent-text">
              View supply records →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
