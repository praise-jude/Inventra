"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useWorkspace } from "@/components/app/CurrencyProvider";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { setupTransferAccount, type TransferAccount, type TransferRow } from "@/lib/actions/transfers";
import { errorMessage } from "@/lib/user-error";

export function TransfersClient({
  account,
  transfers,
  settlementBank,
}: {
  account: TransferAccount | null;
  transfers: TransferRow[];
  settlementBank: string | null;
}) {
  const router = useRouter();
  const { format: formatMoney } = useWorkspace();
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function setup() {
    setBusy(true);
    setError(null);
    try {
      await setupTransferAccount({ phone });
      router.refresh();
    } catch (e) {
      setError(errorMessage(e, "Could not create your account number."));
    } finally {
      setBusy(false);
    }
  }

  const card = "rounded-2xl border border-border bg-surface p-5 shadow-[var(--shadow-sm)]";

  return (
    <div className="flex flex-col gap-4.5">
      {account ? (
        <div className={card}>
          <div className="text-[12px] font-bold uppercase tracking-wide text-text-2">Your account number for customers</div>
          <div className="mt-2 font-mono text-[30px] font-extrabold tracking-[0.06em]">{account.accountNumber}</div>
          <div className="text-[14px] text-text-2">
            {account.bankName} · {account.accountName}
          </div>
          <p className="mt-3 text-[13px] text-muted">
            At the till, choose <b>Bank Transfer</b> and press <b>Wait for transfer</b>. The sale is recorded as soon as the bank confirms the exact amount. Money settles to {settlementBank ?? "your connected bank"}. Paystack charges 1% per transfer (capped at ₦300).
          </p>
        </div>
      ) : !settlementBank ? (
        <div className={card}>
          <div className="text-[15px] font-bold">First, connect your bank</div>
          <p className="mt-1 text-[13.5px] text-text-2">Transfers settle into the bank account you connect on the Online Shop page.</p>
          <Link href="/online-shop" className="mt-3 inline-block text-[13.5px] font-semibold text-accent-text">
            Go to Online Shop →
          </Link>
        </div>
      ) : (
        <div className={card}>
          <div className="text-[15px] font-bold">Get your business account number</div>
          <p className="mt-1 text-[13.5px] text-text-2">
            Customers transfer to this number and the till confirms the payment by itself. Money settles to {settlementBank}.
          </p>
          <div className="mt-3 max-w-xs">
            <Field label="Your phone number" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0803 000 0000" />
          </div>
          {error && <p className="mt-2 text-[13px] text-red">{error}</p>}
          <Button className="mt-3" onClick={setup} loading={busy} disabled={!phone.trim()}>
            Create account number
          </Button>
        </div>
      )}

      <div className={card}>
        <div className="mb-3 text-[15px] font-bold">Transfers received</div>
        {transfers.length === 0 ? (
          <p className="text-[13.5px] text-muted">No transfers yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="text-left text-[11px] font-bold uppercase tracking-[0.04em] text-muted">
                  <th className="py-2 pr-3">When</th>
                  <th className="py-2 pr-3">From</th>
                  <th className="py-2 pr-3 text-right">Amount</th>
                  <th className="py-2">Sale</th>
                </tr>
              </thead>
              <tbody>
                {transfers.map((t) => (
                  <tr key={t.id} className="border-t border-border-2">
                    <td className="py-2 pr-3 whitespace-nowrap">{new Date(t.received_at).toLocaleString()}</td>
                    <td className="py-2 pr-3">
                      {t.sender_name || "Unknown"}
                      {t.sender_bank && <span className="block text-[11.5px] text-muted">{t.sender_bank}</span>}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono font-semibold">{formatMoney(t.amount)}</td>
                    <td className="py-2">
                      {t.sale_id ? (
                        <Link href={`/sales?open=${t.sale_id}`} className="font-semibold text-accent-text">
                          View sale
                        </Link>
                      ) : (
                        <span className="rounded-full bg-amber-weak px-2 py-0.5 text-[11.5px] font-semibold text-amber">Not linked</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
