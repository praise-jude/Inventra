"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { useToast } from "@/components/app/ToastProvider";
import { useWorkspace } from "@/components/app/CurrencyProvider";
import { recordSale, type RecordSaleInput } from "@/lib/actions/sales";
import { searchProductsForPicker, lookupProductByCode, getOfflineCatalog, type ProductPickerRow } from "@/lib/actions/products";
import {
  enqueueSale,
  findInCatalog,
  isNetworkError,
  loadCatalog,
  newSaleId,
  reduceCatalogStock,
  saveCatalog,
  searchCatalog,
} from "@/lib/offline/sales-queue";
import { Field } from "@/components/ui/Field";
import { Select } from "@/components/ui/Select";
import { Button } from "@/components/ui/Button";
import { ReceiptModal } from "@/components/sales/ReceiptModal";
import { PendingApprovalWait } from "@/components/sales/PendingApprovalWait";
import { TransferWaitModal } from "@/components/sales/TransferWaitModal";
import { attachTransferToSale, type TransferAccount } from "@/lib/actions/transfers";
import type { IncomingTransfer } from "@/lib/transfers";
import { errorMessage } from "@/lib/user-error";

const BarcodeScannerModal = dynamic(() =>
  import("@/components/products/BarcodeScannerModal").then((m) => m.BarcodeScannerModal),
);

const PAYMENT_OPTIONS = [
  { value: "cash", label: "Cash" },
  { value: "card", label: "Card" },
  { value: "bank_transfer", label: "Bank Transfer" },
  { value: "mobile_money", label: "Mobile Money" },
];

interface CartLine {
  productId: string;
  name: string;
  price: number;
  availableQty: number;
  qty: number;
  discountPct: number;
}

export function NewSaleForm({
  warehouses,
  taxRate,
  lockedWarehouseId,
  transferAccount,
  payCode = null,
  userId,
}: {
  warehouses: { id: string; name: string }[];
  taxRate: number;
  // Set when the signed-in Cashier is assigned to a branch — their sales
  // should tag that branch automatically rather than leaving it an
  // easy-to-skip optional dropdown (see app/(app)/sales/new/page.tsx).
  lockedWarehouseId?: string | null;
  // The business's own account number (automatic transfer confirmation).
  transferAccount?: TransferAccount | null;
  payCode?: string | null;
  // Who is selling: sales saved offline are tied to this user.
  userId: string;
}) {
  const router = useRouter();
  const flash = useToast();
  const { format: formatMoney } = useWorkspace();

  const [warehouseId, setWarehouseId] = useState(lockedWarehouseId ?? "");

  const [productQuery, setProductQuery] = useState("");
  const [matchingProducts, setMatchingProducts] = useState<ProductPickerRow[]>([]);
  const [showScanner, setShowScanner] = useState(false);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [receiptSaleId, setReceiptSaleId] = useState<string | null>(null);
  const [pendingRequestId, setPendingRequestId] = useState<string | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferWaitId, setTransferWaitId] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  // Products kept on this device for when the network drops.
  const [catalog, setCatalog] = useState<ProductPickerRow[]>(() => (typeof window === "undefined" ? [] : loadCatalog(userId)));
  // Waiting for a transfer needs the bank, so it's online only.
  const autoTransfer = online && paymentMethod === "bank_transfer" && (!!transferAccount || !!payCode);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  // Refresh the saved product list whenever the till opens with network.
  useEffect(() => {
    if (!online) return;
    let cancelled = false;
    getOfflineCatalog()
      .then((rows) => {
        if (cancelled) return;
        saveCatalog(userId, rows);
        setCatalog(rows);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [online, userId]);

  // Debounced search-as-you-type against the same search_products() RPC the
  // Products admin page uses, instead of loading the whole active catalog
  // into the browser upfront — matches mobile's item picker.
  useEffect(() => {
    const q = productQuery.trim();
    if (!q) return;
    let cancelled = false;
    const id = setTimeout(() => {
      if (!online) {
        setMatchingProducts(searchCatalog(catalog, q, 8));
        return;
      }
      searchProductsForPicker(q, 8)
        .then((rows) => {
          if (!cancelled) setMatchingProducts(rows);
        })
        .catch(() => {
          // No answer from the server: search the saved list instead.
          if (!cancelled) setMatchingProducts(searchCatalog(catalog, q, 8));
        });
    }, online ? 250 : 0);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [productQuery, online, catalog]);

  const visibleMatches = productQuery.trim() ? matchingProducts : [];

  function addProduct(product: { id: string; name: string; price: number; qty: number }) {
    setProductQuery("");
    setMatchingProducts([]);
    setCart((c) => {
      const existing = c.find((l) => l.productId === product.id);
      if (existing) {
        return c.map((l) => (l.productId === product.id ? { ...l, qty: Math.min(l.qty + 1, product.qty) } : l));
      }
      return [...c, { productId: product.id, name: product.name, price: product.price, availableQty: product.qty, qty: 1, discountPct: 0 }];
    });
  }

  function updateLine(productId: string, patch: Partial<CartLine>) {
    setCart((c) => c.map((l) => (l.productId === productId ? { ...l, ...patch } : l)));
  }

  function removeLine(productId: string) {
    setCart((c) => c.filter((l) => l.productId !== productId));
  }

  // Barcode or SKU to product: the server when online, the saved list when not.
  async function findByCode(code: string): Promise<{ id: string; name: string; price: number; qty: number } | null> {
    const local = () => {
      const row = findInCatalog(catalog, code);
      return row ? { id: row.id, name: row.name, price: row.sellPrice, qty: row.qty } : null;
    };
    if (!online) return local();
    try {
      const match = await lookupProductByCode(code);
      return match ? { id: match.id, name: match.name, price: match.sell_price, qty: match.qty_on_hand } : null;
    } catch {
      return local();
    }
  }

  async function handleProductSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter") return;
    const code = productQuery.trim();
    if (!code) return;
    const match = await findByCode(code);
    if (match) addProduct(match);
  }

  async function handleScanDetected(code: string) {
    setShowScanner(false);
    const match = await findByCode(code);
    if (match) {
      addProduct(match);
    } else {
      setError(`No product found for code "${code}"`);
    }
  }

  const totals = useMemo(() => {
    let subtotal = 0;
    let discount = 0;
    for (const l of cart) {
      const lineSubtotal = l.price * l.qty;
      subtotal += lineSubtotal;
      discount += lineSubtotal * (l.discountPct / 100);
    }
    const taxable = subtotal - discount;
    const tax = taxable * (taxRate / 100);
    return { subtotal, discount, tax, total: taxable + tax };
  }, [cart, taxRate]);

  // Keeps the sale on this device to send when the network is back.
  function saveOffline(input: RecordSaleInput) {
    const items = input.items;
    enqueueSale({
      id: input.clientId!,
      userId,
      input: { ...input, offline: true, soldAt: input.soldAt ?? new Date().toISOString() },
      total: Math.round(totals.total * 100) / 100,
      label: cart.map((l) => `${l.qty} × ${l.name}`).join(", "),
    });
    reduceCatalogStock(userId, items);
    setCatalog(loadCatalog(userId));
    setCart([]);
    setNotes("");
    flash("Saved on this device. It will be sent when the network is back.");
  }

  async function submitSale(waitId: string | null, extraNote: string | null) {
    setSaving(true);
    // Same id on every try, so a sale that reached the server before the
    // network dropped is never recorded twice.
    const input: RecordSaleInput = {
      warehouseId: warehouseId || undefined,
      items: cart.map((l) => ({ productId: l.productId, qty: l.qty, discountPct: l.discountPct })),
      paymentMethod,
      notes: [notes.trim(), extraNote].filter(Boolean).join(" · "),
      clientId: newSaleId(),
      soldAt: new Date().toISOString(),
    };
    if (!waitId && !navigator.onLine) {
      saveOffline(input);
      setSaving(false);
      return;
    }
    try {
      const result = await recordSale(input);
      if (result.status === "pending_approval") {
        setPendingRequestId(result.approvalRequestId ?? null);
        return;
      }
      if (waitId && result.saleId) await attachTransferToSale(waitId, result.saleId).catch(() => {});
      setTransferWaitId(null);
      flash("Sale recorded");
      router.refresh();
      setReceiptSaleId(result.saleId ?? null);
    } catch (err) {
      if (!waitId && isNetworkError(err)) saveOffline(input);
      else setError(errorMessage(err, "Could not record the sale."));
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (cart.length === 0) {
      setError("Add at least one product.");
      return;
    }
    if (autoTransfer) {
      setTransferOpen(true);
      return;
    }
    await submitSale(null, null);
  }

  // Stable identity: the modal's effect depends on it.
  const handleTransferReceived = useCallback(
    (waitId: string, transfer: IncomingTransfer, approvedBy?: string) => {
      setTransferWaitId(waitId);
      setTimeout(
        () => {
          setTransferOpen(false);
          void submitSale(
            waitId,
            approvedBy
              ? `Payment of ${formatMoney(transfer.amount)} approved by ${approvedBy} (not confirmed by the bank)`
              : `Transfer confirmed: ${formatMoney(transfer.amount)} from ${transfer.sender_name || "customer"}`,
          );
        },
        approvedBy ? 0 : 1200,
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cart, warehouseId, paymentMethod, notes],
  );

  function handleApprovalApproved(saleId: string | null) {
    setPendingRequestId(null);
    if (transferWaitId && saleId) void attachTransferToSale(transferWaitId, saleId).catch(() => {});
    setTransferWaitId(null);
    setSaving(false);
    flash("Approved — sale recorded");
    router.refresh();
    if (saleId) setReceiptSaleId(saleId);
    else setCart([]);
  }

  function handleApprovalRejected(reason: string | null) {
    setPendingRequestId(null);
    setSaving(false);
    setError(reason ? `Discount request rejected: ${reason}` : "Discount request was rejected.");
  }

  function handleApprovalCancelled() {
    setPendingRequestId(null);
    setSaving(false);
  }

  function closeReceipt() {
    const saleId = receiptSaleId;
    setReceiptSaleId(null);
    if (saleId) router.push(`/sales?open=${saleId}`);
  }

  return (
    <>
    <form onSubmit={handleSubmit} className="animate-fade-up flex flex-col gap-4.5">
      <div className="rounded-2xl border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
        <div className="mb-3.5 text-[15px] font-bold">Items</div>
        <div className="relative flex gap-2">
          <input
            value={productQuery}
            onChange={(e) => setProductQuery(e.target.value)}
            onKeyDown={handleProductSearchKeyDown}
            placeholder="Search products to add by name, SKU, or scan a barcode…"
            className="h-[42px] flex-1 rounded-[9px] border border-border bg-surface px-[13px] text-[14px] text-text outline-none focus:border-accent"
          />
          <button
            type="button"
            onClick={() => setShowScanner(true)}
            className="h-[42px] rounded-[9px] border border-border bg-surface px-3.5 text-[13px] font-semibold text-text hover:bg-hover"
          >
            📷 Scan
          </button>
          {visibleMatches.length > 0 && (
            <div className="absolute z-10 mt-1 w-full overflow-hidden rounded-[9px] border border-border bg-surface shadow-[var(--shadow-lg)]">
              {visibleMatches.map((p) => (
                <button
                  type="button"
                  key={p.id}
                  onClick={() => addProduct({ id: p.id, name: p.name, price: p.sellPrice, qty: p.qty })}
                  className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-[13px] hover:bg-hover"
                  disabled={p.qty <= 0}
                >
                  <span>
                    {p.emoji || "📦"} {p.name} <span className="text-muted">({p.sku})</span>
                  </span>
                  <span className="font-mono text-[12px] text-muted">{p.qty <= 0 ? "Out of stock" : `${p.qty} in stock`}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {cart.length > 0 && (
          <div className="mt-3.5 overflow-hidden rounded-[10px] border border-border">
            <table className="w-full border-collapse">
              <thead>
                <tr className="bg-surface-2">
                  <th className="px-3 py-2 text-left text-[11px] font-bold uppercase tracking-[0.04em] text-muted">Product</th>
                  <th className="px-3 py-2 text-right text-[11px] font-bold uppercase tracking-[0.04em] text-muted">Qty</th>
                  <th className="px-3 py-2 text-right text-[11px] font-bold uppercase tracking-[0.04em] text-muted">Discount %</th>
                  <th className="px-3 py-2 text-right text-[11px] font-bold uppercase tracking-[0.04em] text-muted">Line total</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {cart.map((l) => {
                  const lineTotal = l.price * l.qty * (1 - l.discountPct / 100);
                  return (
                    <tr key={l.productId} className="border-t border-border-2">
                      <td className="px-3 py-2 text-[13px] font-semibold">{l.name}</td>
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number"
                          min={1}
                          max={l.availableQty}
                          value={l.qty}
                          onChange={(e) => updateLine(l.productId, { qty: Math.max(1, Math.min(Number(e.target.value) || 1, l.availableQty)) })}
                          className="h-8 w-16 rounded-[7px] border border-border bg-surface px-2 text-right text-[13px]"
                        />
                      </td>
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={l.discountPct}
                          onChange={(e) => updateLine(l.productId, { discountPct: Math.max(0, Math.min(Number(e.target.value) || 0, 100)) })}
                          className="h-8 w-16 rounded-[7px] border border-border bg-surface px-2 text-right text-[13px]"
                        />
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-[13px] font-bold">{formatMoney(lineTotal)}</td>
                      <td className="px-3 py-2 text-right">
                        <button type="button" onClick={() => removeLine(l.productId)} className="text-[12px] font-semibold text-red">
                          Remove
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {cart.length === 0 && (
          <div
            className="mt-3.5 rounded-[10px] border px-3 py-6 text-center text-[13px] text-muted"
            style={error === "Add at least one product." ? { borderColor: "var(--red)", background: "var(--red-weak)" } : { borderColor: "var(--border)", background: "var(--surface-2)" }}
          >
            Search above to add products to this sale.
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
        <div className="mb-3.5 grid grid-cols-2 gap-3">
          {warehouses.length > 0 && (
            <Select
              label={lockedWarehouseId ? "Branch" : "Branch (optional)"}
              value={warehouseId}
              onChange={(e) => setWarehouseId(e.target.value)}
              disabled={!!lockedWarehouseId}
            >
              {!lockedWarehouseId && <option value="">Unassigned</option>}
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </Select>
          )}
          <Select label="Payment method" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
            {PAYMENT_OPTIONS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </Select>
          <Field label="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1.5 border-t border-border pt-3.5 text-[13px]">
          <div className="flex justify-between text-text-2">
            <span>Subtotal</span>
            <span className="font-mono">{formatMoney(totals.subtotal)}</span>
          </div>
          <div className="flex justify-between text-text-2">
            <span>Discount</span>
            <span className="font-mono">-{formatMoney(totals.discount)}</span>
          </div>
          <div className="flex justify-between text-text-2">
            <span>Tax ({taxRate}%)</span>
            <span className="font-mono">{formatMoney(totals.tax)}</span>
          </div>
          <div className="flex justify-between text-[16px] font-bold">
            <span>Total</span>
            <span className="font-mono">{formatMoney(totals.total)}</span>
          </div>
        </div>
        {!online && (
          <p className="mt-3 rounded-[9px] bg-amber-weak px-3 py-2 text-[12.5px] font-medium text-amber">
            No network. Cash and card sales are saved on this device and sent automatically when the network is back.
            Transfer and QR payments need the network to confirm with the bank.
          </p>
        )}
        {error && <p className="mt-3 text-[13px] font-medium text-red">{error}</p>}
        <div className="mt-4 flex justify-end gap-2.5">
          <Button type="submit" loading={saving} disabled={cart.length === 0}>
            {saving ? "Recording…" : autoTransfer ? "Wait for payment" : online ? "Record sale" : "Save sale (offline)"}
          </Button>
        </div>
      </div>
    </form>
    {showScanner && <BarcodeScannerModal onDetected={handleScanDetected} onClose={() => setShowScanner(false)} />}
    {receiptSaleId && <ReceiptModal saleId={receiptSaleId} onClose={closeReceipt} />}
    {transferOpen && (transferAccount || payCode) && (
      <TransferWaitModal
        amount={Math.round(totals.total * 100) / 100}
        account={transferAccount ?? null}
        payCode={payCode}
        formatMoney={formatMoney}
        onReceived={handleTransferReceived}
        onClose={() => setTransferOpen(false)}
      />
    )}
    {pendingRequestId && (
      <PendingApprovalWait
        requestId={pendingRequestId}
        onApproved={handleApprovalApproved}
        onRejected={handleApprovalRejected}
        onCancelled={handleApprovalCancelled}
      />
    )}
    </>
  );
}
