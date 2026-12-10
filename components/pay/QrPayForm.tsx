"use client";

import { useState } from "react";
import { formatMoney } from "@/lib/currency";
import { startQrPayment } from "@/lib/actions/qr-pay";

export function QrPayForm({ code, currency, fixedAmount, waitId, canPayOnline }: { code: string; currency: string; fixedAmount: number | null; waitId: string | null; canPayOnline: boolean }) {
  const [amount, setAmount] = useState(fixedAmount !== null ? String(fixedAmount) : "");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const value = fixedAmount ?? (Number(amount) || 0);
  const field = "mt-1 h-11 w-full rounded-[10px] border border-border bg-surface px-3 text-[15px] outline-none focus:border-accent";

  if (!canPayOnline) return <p className="mt-4 text-[14px] text-text-2">This business doesn&apos;t take card payments here yet. Please pay by transfer or at the counter.</p>;

  async function pay(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await startQrPayment({ code, amount: value, email, waitId });
    if (res.ok) {
      window.location.assign(res.redirectUrl);
      return;
    }
    setError(res.error);
    setBusy(false);
  }

  return (
    <form onSubmit={pay} className="mt-4 flex flex-col gap-3">
      {fixedAmount === null && (
        <label className="text-[12.5px] font-semibold text-text-2">
          Amount to pay
          <input type="number" inputMode="decimal" min={50} step="0.01" required autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" className={`${field} font-mono text-[20px]`} />
        </label>
      )}
      <label className="text-[12.5px] font-semibold text-text-2">
        Your email for a receipt (optional)
        <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={field} />
      </label>
      {error && (
        <p role="alert" className="rounded-lg bg-red-weak px-3 py-2 text-[13px] text-red">
          {error}
        </p>
      )}
      <button disabled={busy || value <= 0} className="h-12 rounded-[12px] bg-accent text-[16px] font-bold text-white disabled:opacity-60">
        {busy ? "Please wait…" : `Pay ${value > 0 ? formatMoney(value, currency) : ""} now`}
      </button>
      <p className="text-center text-[12px] text-muted">Card, bank app, USSD or transfer</p>
    </form>
  );
}
