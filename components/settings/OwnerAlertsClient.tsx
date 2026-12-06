"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { formatMoney } from "@/lib/currency";
import { saveOwnerAlertSettings, sendTestDailyReport, type OwnerAlertSettings } from "@/lib/actions/owner-alerts";
import { errorMessage } from "@/lib/user-error";

interface RecentAlert {
  id: string;
  kind: string;
  details: Record<string, unknown>;
  createdAt: string;
}

function describe(a: RecentAlert, currency: string): string {
  const d = a.details as Record<string, number | string>;
  const money = (n: unknown) => formatMoney(Number(n ?? 0), currency);
  if (a.kind === "sale_voided") return `Sale of ${money(d.total)} deleted`;
  if (a.kind === "big_discount") return `${d.pct}% discount (${money(d.discount)} off)`;
  if (a.kind === "cash_mismatch") return `Cash ${Number(d.difference) < 0 ? "short" : "over"} by ${money(Math.abs(Number(d.difference)))}`;
  return a.kind;
}

export function OwnerAlertsClient({
  isOwner,
  isPremium,
  currency,
  initial,
  recent,
}: {
  isOwner: boolean;
  isPremium: boolean;
  currency: string;
  initial: OwnerAlertSettings;
  recent: RecentAlert[];
}) {
  const [s, setS] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function run(fn: () => Promise<void>, okText: string) {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ ok: true, text: okText });
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e, "Something went wrong.") });
    } finally {
      setBusy(false);
    }
  }

  const card = "rounded-2xl border border-border bg-surface p-5 shadow-[var(--shadow-sm)]";
  const toggle = (key: "dailyReport" | "instantAlerts", title: string, desc: string) => (
    <label className="flex cursor-pointer items-start gap-3 py-3">
      <input type="checkbox" className="mt-1 h-4 w-4" checked={s[key]} disabled={!isOwner} onChange={(e) => setS({ ...s, [key]: e.target.checked })} />
      <span>
        <span className="block text-[14px] font-semibold">{title}</span>
        <span className="block text-[12.5px] text-muted">{desc}</span>
      </span>
    </label>
  );

  return (
    <div className="flex max-w-[720px] flex-col gap-4.5">
      <div className={card}>
        <div className="text-[15px] font-bold">Keep an eye on the shop when you&apos;re away</div>
        <p className="mt-1 text-[13px] text-text-2">Sent to the business owner in the app, by phone notification and by email.</p>
        <div className="mt-2 divide-y divide-border-2">
          {toggle("dailyReport", "Daily report at 8:30pm", "Today's sales, profit, cash expected in the till, best sellers and items running low.")}
          {toggle("instantAlerts", "Instant theft alerts", "Right away when a sale is deleted, a big discount is given, or the cash at closing doesn't match.")}
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field
            label="Alert me when a discount is at least (%)"
            type="number"
            min={1}
            max={100}
            value={String(s.discountAlertPct)}
            disabled={!isOwner}
            onChange={(e) => setS({ ...s, discountAlertPct: Number(e.target.value) })}
          />
          <Field
            label={isPremium ? "Also text this phone (WhatsApp/SMS)" : "Text alerts to a phone (Premium)"}
            type="tel"
            placeholder="0803 000 0000"
            value={s.alertPhone}
            disabled={!isOwner || !isPremium}
            onChange={(e) => setS({ ...s, alertPhone: e.target.value })}
          />
        </div>
        {!isOwner && <p className="mt-3 text-[12.5px] text-muted">Only the business owner can change these.</p>}
        {msg && <p className={`mt-3 text-[13px] ${msg.ok ? "text-green" : "text-red"}`}>{msg.text}</p>}
        <div className="mt-4 flex flex-wrap gap-2.5">
          {isOwner && (
            <Button onClick={() => run(() => saveOwnerAlertSettings(s), "Saved.")} loading={busy}>
              Save
            </Button>
          )}
          <Button variant="secondary" onClick={() => run(sendTestDailyReport, "Sent: check your email.")} disabled={busy}>
            Email me today&apos;s report now
          </Button>
        </div>
      </div>

      <div className={card}>
        <div className="mb-2 text-[15px] font-bold">Recent alerts</div>
        {recent.length === 0 ? (
          <p className="text-[13px] text-muted">No alerts yet. That&apos;s good news.</p>
        ) : (
          <ul className="divide-y divide-border-2 text-[13.5px]">
            {recent.map((a) => (
              <li key={a.id} className="flex justify-between gap-3 py-2">
                <span>⚠ {describe(a, currency)}</span>
                <span className="shrink-0 text-muted">{new Date(a.createdAt).toLocaleString()}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
