"use client";

import { useState } from "react";
import { setApiAutoRenew, startApiPlanCheckout, startWalletTopup } from "@/lib/actions/api-platform";
import { API_PLANS, WALLET_PRICES, WALLET_PRICE_LABELS, WALLET_TOPUP_MIN, WALLET_TOPUP_PRESETS, PAYMENT_FEE, type ApiPlanKey, type WalletPriceKey } from "@/lib/api-platform/plans";
import { SERVICES } from "@/lib/api-platform/catalog";
import type { AccountSummary } from "@/lib/api-platform/account";
import type { WalletTxnRow } from "@/lib/queries/api-platform";
import { useToast } from "@/components/app/ToastProvider";
import { Panel, formatBytes, naira, shortDate } from "@/components/developers/shared";
import { errorMessage } from "@/lib/user-error";

export function BillingClient({ account, transactions }: { account: AccountSummary; transactions: WalletTxnRow[] }) {
  const flash = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [amount, setAmount] = useState(10_000);
  const [autoRenew, setAutoRenew] = useState(account.plan.autoRenew);

  async function go(key: string, fn: () => Promise<{ url: string }>) {
    setBusy(key);
    try {
      const { url } = await fn();
      window.location.assign(url);
    } catch (err) {
      flash(errorMessage(err, "Could not start checkout."));
      setBusy(null);
    }
  }

  async function toggleRenew() {
    const next = !autoRenew;
    setAutoRenew(next);
    try {
      await setApiAutoRenew(next);
      flash(next ? "Auto-renew is on." : "Auto-renew is off. Your plan ends at the end of this period.");
    } catch (err) {
      setAutoRenew(!next);
      flash(errorMessage(err, "Could not update auto-renew."));
    }
  }

  const current = account.plan.lapsed ? "free" : account.plan.purchasedKey;

  return (
    <div className="flex flex-col gap-4">
      <Panel
        title="API plan"
        action={
          current !== "free" ? (
            <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-text-2">
              <input type="checkbox" checked={autoRenew} onChange={toggleRenew} className="accent-[var(--accent)]" />
              Auto-renew{account.plan.cardLast4 ? ` with ${account.plan.cardBrand ?? "card"} •••• ${account.plan.cardLast4}` : ""}
            </label>
          ) : null
        }
      >
        <div className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-4">
          {API_PLANS.map((p) => {
            const isCurrent = p.key === current;
            return (
              <div key={p.key} className={`flex flex-col rounded-xl border p-4 ${p.highlight ? "border-accent" : "border-border-2"}`}>
                <div className="flex items-center justify-between">
                  <div className="text-[14px] font-bold">{p.name}</div>
                  {p.highlight && <span className="rounded-full bg-accent-weak px-2 py-0.5 text-[10.5px] font-bold text-accent-text">Popular</span>}
                </div>
                <div className="mt-1 text-[22px] font-bold">
                  {p.priceMonthly ? naira(p.priceMonthly) : "₦0"}
                  <span className="text-[12px] font-medium text-muted">/month</span>
                </div>
                <ul className="mt-2 flex flex-1 flex-col gap-1 text-[12.5px] text-text-2">
                  <li>{p.monthlyCalls.toLocaleString()} live calls/month</li>
                  <li>{p.ratePerMinute.toLocaleString()} requests/minute</li>
                  <li>{formatBytes(p.storageBytes)} file storage</li>
                  <li>{p.support} support</li>
                  <li>All {SERVICES.length} APIs + free sandbox</li>
                </ul>
                {isCurrent ? (
                  <div className="mt-3 rounded-[8px] bg-hover py-2 text-center text-[12.5px] font-semibold text-text-2">
                    Current plan{p.key !== "free" && account.plan.currentPeriodEnd ? ` · until ${shortDate(account.plan.currentPeriodEnd)}` : ""}
                  </div>
                ) : p.key === "free" ? (
                  <div className="mt-3 py-2 text-center text-[12px] text-muted">Applies when a paid plan ends</div>
                ) : (
                  <button
                    disabled={busy !== null}
                    onClick={() => go(p.key, () => startApiPlanCheckout(p.key as ApiPlanKey))}
                    className="mt-3 h-9 rounded-[8px] bg-accent text-[12.5px] font-semibold text-white disabled:opacity-60"
                  >
                    {busy === p.key ? "Opening checkout…" : `Choose ${p.name}`}
                  </button>
                )}
              </div>
            );
          })}
        </div>
        <div className="px-5 pb-4 text-[12px] text-muted">
          Paid plans run for one month from payment and renew automatically with the card you pay with. Changing plan starts a new month on the new plan.
        </div>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
        <Panel title={<span>Wallet · <span className="text-accent-text">{naira(account.wallet.balance)}</span></span>}>
          <div className="p-5">
            <div className="mb-3 text-[12.5px] text-text-2">Pay-per-use APIs (SMS, email, identity checks, shipping labels, AI chatbot) draw from this balance. Sandbox calls are always free.</div>
            <div className="mb-3 flex flex-wrap gap-2">
              {WALLET_TOPUP_PRESETS.map((v) => (
                <button
                  key={v}
                  onClick={() => setAmount(v)}
                  aria-pressed={amount === v}
                  className={`rounded-full border px-3 py-1.5 text-[12.5px] font-semibold ${amount === v ? "border-accent bg-accent-weak text-accent-text" : "border-border text-text-2"}`}
                >
                  {naira(v)}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <label className="sr-only" htmlFor="topup-amount">
                Top-up amount
              </label>
              <input
                id="topup-amount"
                type="number"
                min={WALLET_TOPUP_MIN}
                step={500}
                value={amount}
                onChange={(e) => setAmount(Number(e.target.value))}
                className="h-9 w-full rounded-[8px] border border-border bg-surface px-2.5 text-[13px] outline-none focus:border-accent"
              />
              <button
                disabled={busy !== null || amount < WALLET_TOPUP_MIN}
                onClick={() => go("topup", () => startWalletTopup(amount))}
                className="h-9 whitespace-nowrap rounded-[8px] bg-accent px-4 text-[12.5px] font-semibold text-white disabled:opacity-60"
              >
                {busy === "topup" ? "Opening…" : `Top up ${naira(amount || 0)}`}
              </button>
            </div>
          </div>
        </Panel>
        <Panel title="Pay-per-use prices">
          <table className="w-full text-[12.5px]">
            <tbody>
              {(Object.keys(WALLET_PRICES) as WalletPriceKey[]).map((k) => (
                <tr key={k} className="border-t border-border-2 first:border-t-0">
                  <td className="px-5 py-2 text-text-2">{WALLET_PRICE_LABELS[k]}</td>
                  <td className="px-5 py-2 text-right font-mono">{naira(WALLET_PRICES[k])}</td>
                </tr>
              ))}
              <tr className="border-t border-border-2">
                <td className="px-5 py-2 text-text-2">Payments collected (Payment Gateway API)</td>
                <td className="px-5 py-2 text-right font-mono">
                  {PAYMENT_FEE.percent}% (max {naira(PAYMENT_FEE.capNaira)})
                </td>
              </tr>
            </tbody>
          </table>
        </Panel>
      </div>

      <Panel title="Wallet activity">
        {transactions.length === 0 ? (
          <div className="px-5 py-8 text-center text-[13px] text-muted">No wallet activity yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-[12.5px]">
              <thead>
                <tr className="text-left text-[11px] font-bold uppercase tracking-[0.03em] text-muted">
                  <th className="px-5 py-2.5">Date</th>
                  <th className="px-5 py-2.5">Description</th>
                  <th className="px-5 py-2.5 text-right">Amount</th>
                  <th className="px-5 py-2.5 text-right">Balance</th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((t) => (
                  <tr key={t.id} className="border-t border-border-2">
                    <td className="whitespace-nowrap px-5 py-2 text-text-2">{new Date(t.createdAt).toLocaleString()}</td>
                    <td className="px-5 py-2">{t.description ?? t.kind}</td>
                    <td className={`px-5 py-2 text-right font-mono ${t.amount < 0 ? "text-red" : "text-green"}`}>
                      {t.amount < 0 ? "−" : "+"}
                      {naira(Math.abs(t.amount))}
                    </td>
                    <td className="px-5 py-2 text-right font-mono text-text-2">{naira(t.balanceAfter)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
