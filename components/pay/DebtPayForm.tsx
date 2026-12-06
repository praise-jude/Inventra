"use client";

import { useState } from "react";
import { formatMoney } from "@/lib/currency";
import { startDebtPayment } from "@/lib/actions/debt-pay";

export function DebtPayForm({ token, owed, currency }: { token: string; owed: number; currency: string }) {
  const [amount, setAmount] = useState(String(owed));
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const value = Number(amount) || 0;
  const field = "mt-1 h-11 w-full rounded-[10px] border border-border bg-surface px-3 text-[15px] outline-none focus:border-accent";

  async function pay(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await startDebtPayment({ token, amount: value, email });
    if (res.ok) {
      window.location.assign(res.redirectUrl);
      return;
    }
    setError(res.error);
    setBusy(false);
  }

  return (
    <form onSubmit={pay} className="mt-5 flex flex-col gap-3">
      <label className="text-[12.5px] font-semibold text-text-2">
        Amount to pay now
        <input type="number" inputMode="decimal" min={1} max={owed} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className={field} />
      </label>
      <label className="text-[12.5px] font-semibold text-text-2">
        Your email (for the receipt)
        <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={field} />
      </label>
      {error && (
        <p role="alert" className="rounded-lg bg-red-weak px-3 py-2 text-[13px] text-red">
          {error}
        </p>
      )}
      <button disabled={busy || value <= 0} className="h-12 rounded-[12px] bg-accent text-[16px] font-bold text-white disabled:opacity-60">
        {busy ? "Please wait…" : `Pay ${formatMoney(value, currency)} by card or transfer`}
      </button>
    </form>
  );
}
