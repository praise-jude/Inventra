"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { useRouter } from "next/navigation";
import { useWorkspace } from "@/components/app/CurrencyProvider";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { linkPaymentToSale, listLinkableSales, setupTransferAccount, type LinkableSale, type PaymentsBoard, type TransferAccount } from "@/lib/actions/transfers";
import { createClient } from "@/lib/supabase/client";
import { errorMessage } from "@/lib/user-error";

export function TransfersClient({
  orgId,
  isAdmin,
  account,
  board,
  payCode,
  shopName,
  settlementBank,
}: {
  orgId: string;
  isAdmin: boolean;
  account: TransferAccount | null;
  board: PaymentsBoard;
  payCode: string | null;
  shopName: string;
  settlementBank: string | null;
}) {
  const router = useRouter();
  const transfers = board.rows;
  const [live, setLive] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);

  // Live: a new payment (or one being linked to a sale) refreshes the totals
  // and the list at once. A slow refresh as well, in case the live
  // connection drops (weak network).
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel(`payments:org:${orgId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "incoming_transfers", filter: `org_id=eq.${orgId}` }, (payload) => {
        const id = (payload.new as { id?: string } | null)?.id;
        if (payload.eventType === "INSERT" && id) setFresh(id);
        router.refresh();
      })
      .subscribe((status) => setLive(status === "SUBSCRIBED"));
    const poll = setInterval(() => router.refresh(), 60_000);
    return () => {
      clearInterval(poll);
      void supabase.removeChannel(channel);
    };
  }, [orgId, router]);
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
  const stat = (label: string, v: { total: number; count: number }, big = false) => (
    <div className={`${card} ${big ? "sm:col-span-2" : ""}`}>
      <div className="text-[12px] font-bold uppercase tracking-wide text-text-2">{label}</div>
      <div className={`mt-1 font-mono font-extrabold tracking-tight ${big ? "text-[34px] text-green" : "text-[22px]"}`}>{formatMoney(v.total)}</div>
      <div className="text-[12.5px] text-muted">
        {v.count} payment{v.count === 1 ? "" : "s"}
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-4.5">
      <div className="flex items-center gap-2 text-[12.5px] font-semibold" role="status">
        <span className={`inline-block h-2.5 w-2.5 rounded-full ${live ? "animate-pulse bg-green" : "bg-border"}`} aria-hidden="true" />
        <span className={live ? "text-green" : "text-muted"}>{live ? "Live: new payments appear here instantly" : "Connecting…"}</span>
      </div>
      {board.scope.kind === "all" && board.scope.branches.length > 1 && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Branch">
          {[{ id: null as string | null, name: "All branches" }, ...board.scope.branches, { id: "none", name: "Not linked to a branch" }].map((b) => {
            const active = board.scope.kind === "all" && board.scope.selected === b.id;
            return (
              <Link
                key={b.id ?? "all"}
                href={b.id ? `/transfers?branch=${b.id}` : "/transfers"}
                aria-current={active ? "true" : undefined}
                className={`rounded-full border px-3 py-1 text-[12.5px] font-semibold ${active ? "border-accent bg-accent-weak text-accent-text" : "border-border text-text-2"}`}
              >
                {b.name}
              </Link>
            );
          })}
        </div>
      )}
      {board.scope.kind === "branch" && (
        <div className="text-[13px] text-text-2">
          Showing <b>{board.scope.name}</b>, plus payments not yet linked to any branch (counter code, or not yet attached to a sale), so you see money the moment it lands.
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-4">
        {stat("Received today", board.today, true)}
        {stat("Last 7 days", board.last7)}
        {stat("This month", board.month)}
      </div>
      {board.unlinkedToday > 0 && (
        <p className="rounded-xl bg-amber-weak px-4 py-2.5 text-[13px]">
          {board.unlinkedToday} payment{board.unlinkedToday === 1 ? "" : "s"} today {board.unlinkedToday === 1 ? "isn't" : "aren't"} linked to a sale yet (paid with the counter code, or a different amount). At the till, use <b>Customer sent a different amount?</b> to attach it to the sale.
        </p>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {!isAdmin ? (
          account ? (
            <div className={card}>
              <div className="text-[12px] font-bold uppercase tracking-wide text-text-2">Account number for customers</div>
              <div className="mt-2 font-mono text-[28px] font-extrabold tracking-[0.06em]">{account.accountNumber}</div>
              <div className="text-[14px] text-text-2">
                {account.bankName} · {account.accountName}
              </div>
              <p className="mt-3 text-[13px] text-muted">
                At the till, choose <b>Bank Transfer</b> and press <b>Wait for payment</b>: the sale is recorded as soon as the bank confirms the exact amount.
              </p>
            </div>
          ) : null
        ) : account ? (
          <div className={card}>
            <div className="text-[12px] font-bold uppercase tracking-wide text-text-2">Your account number for customers</div>
            <div className="mt-2 font-mono text-[28px] font-extrabold tracking-[0.06em]">{account.accountNumber}</div>
            <div className="text-[14px] text-text-2">
              {account.bankName} · {account.accountName}
            </div>
            <p className="mt-3 text-[13px] text-muted">
              At the till, choose <b>Bank Transfer</b> and press <b>Wait for payment</b>. The sale is recorded as soon as the bank confirms the exact amount. Money settles to {settlementBank ?? "your connected bank"}. Paystack charges 1% per transfer (capped at ₦300).
            </p>
          </div>
        ) : !settlementBank ? (
          <div className={card}>
            <div className="text-[15px] font-bold">First, connect your bank</div>
            <p className="mt-1 text-[13.5px] text-text-2">Transfers and QR payments settle into the bank account you connect on the Online Shop page.</p>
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
        {payCode && <CounterQr payCode={payCode} shopName={shopName} account={account} />}
      </div>

      <div className={card}>
        <div className="mb-3 text-[15px] font-bold">All payments</div>
        {transfers.length === 0 ? (
          <p className="text-[13.5px] text-muted">No payments yet. They appear here the moment a customer pays.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="text-left text-[11px] font-bold uppercase tracking-[0.04em] text-muted">
                  <th className="py-2 pr-3">When</th>
                  <th className="py-2 pr-3">From</th>
                  <th className="py-2 pr-3">How</th>
                  {isAdmin && <th className="py-2 pr-3">Branch</th>}
                  <th className="py-2 pr-3 text-right">Amount</th>
                  <th className="py-2">Sale</th>
                </tr>
              </thead>
              <tbody>
                {transfers.map((t) => (
                  <tr key={t.id} className={`border-t border-border-2 ${t.id === fresh ? "bg-green-weak" : ""}`}>
                    <td className="py-2 pr-3 whitespace-nowrap">{new Date(t.received_at).toLocaleString()}</td>
                    <td className="py-2 pr-3">{t.sender_name || "Unknown"}</td>
                    <td className="py-2 pr-3">
                      <span className="font-semibold">{t.channel === "qr" ? "QR code" : "Transfer"}</span>
                      {t.sender_bank && <span className="block text-[11.5px] text-muted">{t.sender_bank}</span>}
                    </td>
                    {isAdmin && <td className="py-2 pr-3">{t.branchName ?? <span className="text-muted">—</span>}</td>}
                    <td className="py-2 pr-3 text-right font-mono font-semibold">{formatMoney(t.amount)}</td>
                    <td className="py-2">
                      {t.sale_id ? (
                        <Link href={`/sales?open=${t.sale_id}`} className="font-semibold text-accent-text">
                          View sale
                        </Link>
                      ) : (
                        <LinkToSale transferId={t.id} amount={t.amount} formatMoney={formatMoney} onLinked={() => router.refresh()} />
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

// The counter sign: one QR code for any amount (the customer types it).
function CounterQr({ payCode, shopName, account }: { payCode: string; shopName: string; account: TransferAccount | null }) {
  const [qr, setQr] = useState<string | null>(null);
  const [link, setLink] = useState("");
  useEffect(() => {
    const url = `${window.location.origin}/p/${payCode}`;
    let cancelled = false;
    QRCode.toDataURL(url, { width: 640, margin: 1, errorCorrectionLevel: "M" })
      .then((d) => {
        if (!cancelled) {
          setQr(d);
          setLink(url);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [payCode]);

  function printSign() {
    if (!qr) return;
    const w = window.open("", "_blank", "width=720,height=960");
    if (!w) return;
    const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Scan to pay</title>
<style>body{font-family:system-ui,sans-serif;text-align:center;margin:48px;color:#0f172a}h1{font-size:46px;margin:0 0 6px}h2{font-size:24px;margin:0 0 26px;font-weight:600;color:#334155}
img{width:420px;height:420px}p{font-size:20px;color:#334155;margin:18px 0 0}.acct{font-size:30px;font-weight:800;letter-spacing:2px;margin-top:6px;font-family:monospace}</style></head>
<body><h1>Scan to pay</h1><h2>${esc(shopName)}</h2><img src="${qr}" alt=""><p>Point your phone camera at the code · Card, bank app or USSD</p>
${account ? `<p>Or transfer to ${esc(account.bankName)}</p><div class="acct">${esc(account.accountNumber)}</div><p>${esc(account.accountName)}</p>` : ""}
<script>onload=()=>{print()}</script></body></html>`);
    w.document.close();
  }

  return (
    <div className="rounded-2xl border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
      <div className="text-[12px] font-bold uppercase tracking-wide text-text-2">Counter QR code</div>
      <div className="mt-2 flex items-start gap-4">
        {qr ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={qr} alt="Your counter QR code" width={120} height={120} className="h-[120px] w-[120px] shrink-0 rounded-lg bg-white p-1" />
        ) : (
          <div className="h-[120px] w-[120px] shrink-0 animate-pulse rounded-lg bg-surface-2" />
        )}
        <div className="text-[13px] text-text-2">
          Print it and stick it at the counter. Customers scan it, type the amount and pay by card, bank app or USSD; it shows up here at once. At the till, <b>Wait for payment</b> also shows a code for the exact sale amount.
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="secondary" onClick={printSign} disabled={!qr}>
              Print sign
            </Button>
            {link && (
              <a href={link} target="_blank" rel="noopener noreferrer" className="inline-flex h-9 items-center px-1 text-[13px] font-semibold text-accent-text">
                Open the pay page →
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// "Not linked" payment: pick the sale it paid for (closest amount first).
function LinkToSale({ transferId, amount, formatMoney, onLinked }: { transferId: string; amount: number; formatMoney: (n: number) => string; onLinked: () => void }) {
  const [open, setOpen] = useState(false);
  const [sales, setSales] = useState<LinkableSale[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function show() {
    setOpen(true);
    setError(null);
    try {
      setSales(await listLinkableSales(transferId));
    } catch (e) {
      setError(errorMessage(e, "Could not load sales."));
    }
  }

  async function link(s: LinkableSale) {
    if (Math.abs(s.total - amount) > 0.01 && !window.confirm(`This payment is ${formatMoney(amount)} but the sale is ${formatMoney(s.total)}. Link them anyway?`)) return;
    setBusy(s.id);
    setError(null);
    try {
      await linkPaymentToSale(transferId, s.id);
      setOpen(false);
      onLinked();
    } catch (e) {
      setError(errorMessage(e, "Could not link the payment."));
    } finally {
      setBusy(null);
    }
  }

  if (!open) {
    return (
      <div className="flex items-center gap-2">
        <span className="rounded-full bg-amber-weak px-2 py-0.5 text-[11.5px] font-semibold text-amber">Not linked</span>
        <Button variant="secondary" onClick={show}>
          Link to sale
        </Button>
      </div>
    );
  }
  return (
    <div className="min-w-[280px] rounded-xl border border-border bg-surface-2 p-2.5">
      <div className="mb-1.5 flex items-center justify-between text-[12px] font-semibold text-text-2">
        Which sale was this payment for?
        <button type="button" onClick={() => setOpen(false)} className="text-muted" aria-label="Close">
          ✕
        </button>
      </div>
      {error && <p className="mb-1.5 text-[12px] text-red">{error}</p>}
      {sales === null && !error ? (
        <p className="text-[12.5px] text-muted">Loading…</p>
      ) : sales && sales.length === 0 ? (
        <p className="text-[12.5px] text-muted">No unpaid sales in the last 7 days. Record the sale first, then link it.</p>
      ) : (
        <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto">
          {(sales ?? []).map((x) => (
            <li key={x.id} className="flex items-center justify-between gap-2 rounded-lg bg-surface px-2.5 py-1.5 text-[12.5px]">
              <span>
                <span className={`font-mono font-semibold ${Math.abs(x.total - amount) <= 0.01 ? "text-green" : ""}`}>{formatMoney(x.total)}</span> · {x.customer}
                <span className="block text-[11px] text-muted">
                  {new Date(x.createdAt).toLocaleString()}
                  {x.branch ? ` · ${x.branch}` : ""}
                </span>
              </span>
              <Button onClick={() => link(x)} loading={busy === x.id} disabled={!!busy}>
                Link
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
