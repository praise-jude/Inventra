"use client";

import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { Button } from "@/components/ui/Button";
import { approveTransferWaitManually, cancelTransferWait, checkTransferWait, listUnclaimedTransfers, pickTransferForWait, startTransferWait, type TransferAccount, type WaitState } from "@/lib/actions/transfers";
import type { IncomingTransfer } from "@/lib/transfers";
import { errorMessage } from "@/lib/user-error";

const POLL_MS = 3000;

// Shows the shop's account number and the exact amount, then waits until
// Paystack confirms the transfer. The cashier never has to judge an alert.
export function TransferWaitModal({
  amount,
  account,
  payCode,
  formatMoney,
  onReceived,
  onClose,
}: {
  amount: number;
  account: TransferAccount | null;
  payCode: string | null;
  formatMoney: (n: number) => string;
  onReceived: (waitId: string, transfer: IncomingTransfer, approvedBy?: string) => void;
  onClose: () => void;
}) {
  const [state, setState] = useState<WaitState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [others, setOthers] = useState<IncomingTransfer[] | null>(null);
  const [copied, setCopied] = useState(false);
  const done = useRef(false);
  const [qr, setQr] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    startTransferWait(amount)
      .then((s) => !cancelled && setState(s))
      .catch((e) => !cancelled && setError(errorMessage(e, "Could not start.")));
    return () => {
      cancelled = true;
    };
  }, [amount]);

  const waitId = state?.waitId;
  const waiting = state?.status === "waiting";

  // The customer scans this with their phone camera and pays the exact
  // amount by card, bank app or USSD; the till hears about it like a transfer.
  useEffect(() => {
    if (!payCode || !waitId) return;
    let cancelled = false;
    QRCode.toDataURL(`${window.location.origin}/p/${payCode}?w=${waitId}`, { width: 360, margin: 1, errorCorrectionLevel: "M" })
      .then((url) => !cancelled && setQr(url))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [payCode, waitId]);
  useEffect(() => {
    if (!waitId || !waiting) return;
    const id = setInterval(() => {
      checkTransferWait(waitId)
        .then(setState)
        .catch(() => {});
    }, POLL_MS);
    return () => clearInterval(id);
  }, [waitId, waiting]);

  useEffect(() => {
    if (state?.status === "received" && state.transfer && !done.current) {
      done.current = true;
      if (navigator.vibrate) navigator.vibrate([80, 60, 80]);
      onReceived(state.waitId, state.transfer);
    }
  }, [state, onReceived]);

  async function close() {
    if (state?.status === "waiting") await cancelTransferWait(state.waitId).catch(() => {});
    onClose();
  }

  const [approving, setApproving] = useState(false);
  async function approve() {
    if (!state) return;
    if (!window.confirm(`Only approve if you can see ${formatMoney(amount)} in the business account (bank alert or bank app). This is recorded with your name.`)) return;
    setApproving(true);
    setError(null);
    try {
      const res = await approveTransferWaitManually(state.waitId);
      done.current = true;
      onReceived(state.waitId, { id: "manual", amount: res.amount, sender_name: null, sender_bank: null, received_at: new Date().toISOString() }, res.approvedBy);
    } catch (e) {
      setError(errorMessage(e, "Could not approve the payment."));
      setApproving(false);
    }
  }

  async function showOthers() {
    setOthers(await listUnclaimedTransfers().catch(() => []));
  }

  async function pick(t: IncomingTransfer) {
    if (!state) return;
    try {
      setState(await pickTransferForWait(state.waitId, t.id));
    } catch (e) {
      setError(errorMessage(e, "Could not use that transfer."));
      void showOthers();
    }
  }

  function copy() {
    if (!account) return;
    void navigator.clipboard?.writeText(account.accountNumber).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  const received = state?.status === "received" && state.transfer;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(15,20,32,.5)] p-4" role="dialog" aria-modal="true" aria-labelledby="transfer-title">
      <div className="w-full max-w-md rounded-2xl bg-surface p-6 shadow-[var(--shadow-lg)]">
        {received ? (
          <div className="text-center">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-green-weak text-[28px] text-green">✓</div>
            <h2 id="transfer-title" className="text-[20px] font-bold">
              {formatMoney(received.amount)} received
            </h2>
            <p className="mt-1 text-[14px] text-text-2">
              From {received.sender_name || "the customer"}
              {received.sender_bank ? ` · ${received.sender_bank}` : ""}
            </p>
            <p className="mt-3 text-[13px] text-muted">Confirmed by the bank. Recording the sale…</p>
          </div>
        ) : (
          <>
            <h2 id="transfer-title" className="text-[13px] font-bold uppercase tracking-wide text-text-2">
              Ask the customer to pay exactly
            </h2>
            <div className="mt-1 font-mono text-[32px] font-extrabold tracking-tight">{formatMoney(amount)}</div>
            {payCode && (
              <div className="mt-4 flex items-center gap-4 rounded-xl border border-border p-3">
                {qr ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={qr} alt="QR code to pay this amount" width={132} height={132} className="h-[132px] w-[132px] shrink-0 rounded-lg bg-white p-1" />
                ) : (
                  <div className="h-[132px] w-[132px] shrink-0 animate-pulse rounded-lg bg-surface-2" />
                )}
                <div className="text-[13px] text-text-2">
                  <div className="text-[14px] font-bold text-text">Scan to pay</div>
                  The customer points their phone camera here and pays this exact amount by card, bank app or USSD.
                </div>
              </div>
            )}
            {account && (
              <div className="mt-3 rounded-xl border border-border bg-surface-2 p-4">
                <div className="text-[12px] font-semibold text-muted">{payCode ? "Or transfer to " : ""}{account.bankName}</div>
                <button type="button" onClick={copy} className="mt-0.5 font-mono text-[26px] font-bold tracking-[0.06em]" aria-label={`Copy account number ${account.accountNumber}`}>
                  {account.accountNumber}
                </button>
                <div className="text-[13px] text-text-2">{account.accountName}</div>
                {copied && <div className="mt-1 text-[12px] font-semibold text-green">Copied</div>}
              </div>
            )}
            <div className="mt-4 flex items-center gap-2.5 text-[14px] text-text-2" role="status">
              {error ? (
                <span className="text-red">{error}</span>
              ) : (
                <>
                  <span className="inline-block h-3 w-3 animate-pulse rounded-full bg-accent" aria-hidden="true" />
                  Waiting for the bank to confirm… you don&apos;t need to check any alert.
                </>
              )}
            </div>

            {others === null ? (
              <button type="button" onClick={showOthers} className="mt-4 text-[13px] font-semibold text-accent-text">
                Customer sent a different amount?
              </button>
            ) : (
              <div className="mt-4">
                <div className="mb-1.5 text-[12.5px] font-semibold text-text-2">Recent transfers not yet used</div>
                {others.length === 0 ? (
                  <p className="text-[13px] text-muted">None in the last hour.</p>
                ) : (
                  <ul className="divide-y divide-border-2 rounded-xl border border-border">
                    {others.map((t) => (
                      <li key={t.id} className="flex items-center justify-between gap-3 px-3 py-2 text-[13px]">
                        <span>
                          <span className="font-semibold">{formatMoney(t.amount)}</span> · {t.sender_name || "Unknown sender"}
                          <span className="block text-[11.5px] text-muted">{new Date(t.received_at).toLocaleTimeString()}</span>
                        </span>
                        <Button type="button" variant="secondary" onClick={() => pick(t)}>
                          Use this
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
              <Button type="button" onClick={approve} loading={approving} disabled={!state || state.status !== "waiting"}>
                ✓ Payment received: approve
              </Button>
              <Button type="button" variant="secondary" onClick={close} disabled={approving}>
                Cancel
              </Button>
            </div>
            <p className="mt-2 text-[11.5px] text-muted">Approve only when you can see the money in the account. Approvals are recorded with your name.</p>
          </>
        )}
      </div>
    </div>
  );
}
