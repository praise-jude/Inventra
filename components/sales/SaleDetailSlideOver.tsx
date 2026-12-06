"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { useToast } from "@/components/app/ToastProvider";
import { useWorkspace } from "@/components/app/CurrencyProvider";
import { deleteSale } from "@/lib/actions/sales";
import type { SaleDetail } from "@/lib/queries/sales";
import type { PaymentMethod } from "@/lib/supabase/database.types";
import { ReceiptModal } from "@/components/sales/ReceiptModal";
import { useEntitlementsContext } from "@/components/billing/EntitlementsProvider";
import { errorMessage } from "@/lib/user-error";

const SaleEditModal = dynamic(() => import("@/components/sales/SaleEditModal").then((m) => m.SaleEditModal));

const PAYMENT_LABEL: Record<PaymentMethod, string> = {
  cash: "Cash",
  card: "Card",
  bank_transfer: "Bank Transfer",
  mobile_money: "Mobile Money",
};

export function SaleDetailSlideOver({
  sale,
  canDelete,
  onClose,
}: {
  sale: SaleDetail;
  canDelete: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const flash = useToast();
  const { format: formatMoney, formatDateTime } = useWorkspace();
  const { isPremium, openUpgradeModal } = useEntitlementsContext();
  const [showEdit, setShowEdit] = useState(false);
  const [showReceipt, setShowReceipt] = useState(false);
  const [busy, setBusy] = useState(false);

  async function handleDelete() {
    if (!window.confirm("Delete this sale? Stock will be restocked and this can't be undone.")) return;
    setBusy(true);
    try {
      const result = await deleteSale(sale.id);
      if (result.status === "pending_approval") {
        flash("Void submitted for manager approval");
      } else {
        flash("Sale deleted");
      }
      onClose();
      router.refresh();
    } catch (err) {
      flash(errorMessage(err, "Could not delete the sale."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div onClick={onClose} className="animate-fade-in fixed inset-0 z-[70] bg-[rgba(15,20,32,.4)]" />
      <div className="scroll animate-slide-over fixed inset-y-0 right-0 z-[71] w-[460px] max-w-[92vw] overflow-y-auto border-l border-border bg-surface shadow-[var(--shadow-lg)]">
        <div className="sticky top-0 z-[2] flex items-center gap-3 border-b border-border bg-surface px-[22px] py-[18px]">
          <div className="flex h-11 w-11 items-center justify-center rounded-[11px] bg-accent-weak text-[20px]">🧾</div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[16px] font-bold tracking-tight">{sale.customerName}</div>
            <div className="text-[12px] text-muted">{formatDateTime(sale.createdAt)}</div>
          </div>
          <button onClick={onClose} className="h-8 w-8 rounded-[8px] border border-border bg-surface text-[15px] text-text">
            ✕
          </button>
        </div>
        <div className="px-[22px] py-5">
          <div className="mb-5 flex gap-2">
            <button
              onClick={() => (isPremium ? setShowEdit(true) : openUpgradeModal())}
              className="flex h-[38px] flex-1 items-center justify-center gap-1.5 rounded-[9px] bg-accent text-[13px] font-semibold text-white"
            >
              Edit
              {!isPremium && <span className="rounded-full bg-white/25 px-1.5 py-px text-[9.5px] font-bold">PRO</span>}
            </button>
            <button
              onClick={() => (isPremium ? setShowReceipt(true) : openUpgradeModal())}
              className="flex h-[38px] items-center gap-1.5 rounded-[9px] border border-border bg-surface px-3.5 text-[13px] font-semibold text-text hover:bg-hover"
            >
              🧾 Receipt
              {!isPremium && <span className="rounded-full bg-accent-weak px-1.5 py-px text-[9.5px] font-bold text-accent-text">PRO</span>}
            </button>
            {canDelete && (
              <button
                onClick={() => (isPremium ? handleDelete() : openUpgradeModal())}
                disabled={busy}
                className="flex h-[38px] items-center gap-1.5 rounded-[9px] border border-border bg-surface px-3.5 text-[13px] font-semibold text-red"
              >
                Delete
                {!isPremium && <span className="rounded-full bg-accent-weak px-1.5 py-px text-[9.5px] font-bold text-accent-text">PRO</span>}
              </button>
            )}
          </div>
          <div className="mb-2.5 text-[14px] font-bold">Items</div>
          <div className="mb-5 flex flex-col gap-2">
            {sale.items.map((i) => (
              <div key={i.id} className="flex items-center justify-between rounded-[10px] border border-border bg-surface-2 px-3 py-2.5">
                <div>
                  <div className="text-[13px] font-semibold">{i.productName}</div>
                  <div className="text-[11px] text-muted">
                    {i.qty} × {formatMoney(i.unitPrice)}
                  </div>
                </div>
                <div className="font-mono text-[13px] font-bold">{formatMoney(i.lineTotal)}</div>
              </div>
            ))}
          </div>

          <div className="mb-5 flex flex-col gap-1.5 rounded-xl border border-border p-3.5 text-[13px]">
            <div className="flex justify-between text-text-2">
              <span>Subtotal</span>
              <span className="font-mono">{formatMoney(sale.subtotal)}</span>
            </div>
            <div className="flex justify-between text-text-2">
              <span>Discount</span>
              <span className="font-mono">-{formatMoney(sale.discountAmount)}</span>
            </div>
            <div className="flex justify-between text-text-2">
              <span>Tax</span>
              <span className="font-mono">{formatMoney(sale.taxAmount)}</span>
            </div>
            <div className="flex justify-between border-t border-border pt-1.5 text-[15px] font-bold">
              <span>Total</span>
              <span className="font-mono">{formatMoney(sale.total)}</span>
            </div>
          </div>

          <div className="mb-2.5 text-[14px] font-bold">Payment</div>
          <div className="mb-5 flex flex-col gap-2">
            {sale.payments.map((p, i) => (
              <div key={i} className="flex items-center justify-between rounded-[10px] border border-border bg-surface-2 px-3 py-2.5">
                <div className="text-[13px] font-semibold">{PAYMENT_LABEL[p.method]}</div>
                <div className="font-mono text-[13px] font-bold">{formatMoney(p.amount)}</div>
              </div>
            ))}
          </div>

          {sale.notes && (
            <div className="rounded-[10px] border border-border bg-surface-2 px-3 py-2.5 text-[12.5px] text-text-2">{sale.notes}</div>
          )}
        </div>
      </div>
      {showEdit && (
        <SaleEditModal
          sale={sale}
          paymentMethod={sale.payments.length === 1 ? sale.payments[0].method : null}
          onClose={() => setShowEdit(false)}
        />
      )}
      {showReceipt && <ReceiptModal saleId={sale.id} onClose={() => setShowReceipt(false)} />}
    </>
  );
}
