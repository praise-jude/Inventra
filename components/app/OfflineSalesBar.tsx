"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { recordSale } from "@/lib/actions/sales";
import { useWorkspace } from "@/components/app/CurrencyProvider";
import { useToast } from "@/components/app/ToastProvider";
import { errorMessage } from "@/lib/user-error";
import { isNetworkError, queuedFor, QUEUE_EVENT, QUEUE_KEY, removeQueued, updateQueued, type QueuedSale } from "@/lib/offline/sales-queue";

function subscribeQueue(cb: () => void) {
  window.addEventListener(QUEUE_EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(QUEUE_EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

function subscribeOnline(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

// Shows when the network is down or sales made offline are waiting, and
// sends them (oldest first) as soon as the network is back: on the
// browser's "online" event, when the tab comes back into view, and every
// 20 seconds while anything is waiting. A sale the server refuses (product
// deleted, plan limit reached...) is kept with the reason, never dropped.
export function OfflineSalesBar({ userId }: { userId: string }) {
  const router = useRouter();
  const flash = useToast();
  const { format: formatMoney } = useWorkspace();
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  const raw = useSyncExternalStore(subscribeQueue, () => localStorage.getItem(QUEUE_KEY) ?? "[]", () => "[]");
  const queue = useMemo<QueuedSale[]>(() => {
    try {
      return (JSON.parse(raw) as QueuedSale[]).filter((q) => q.userId === userId);
    } catch {
      return [];
    }
  }, [raw, userId]);
  const [sending, setSending] = useState(false);
  const [open, setOpen] = useState(false);
  const busy = useRef(false);

  const sendAll = useCallback(async () => {
    if (busy.current || !navigator.onLine) return;
    const waiting = queuedFor(userId).filter((q) => q.status === "waiting");
    if (waiting.length === 0) return;
    busy.current = true;
    setSending(true);
    let sent = 0;
    let approvals = 0;
    try {
      for (const q of waiting) {
        try {
          const result = await recordSale(q.input);
          removeQueued(q.id);
          if (result.status === "pending_approval") approvals += 1;
          else sent += 1;
        } catch (err) {
          if (isNetworkError(err)) break; // Still no real connection: try later.
          updateQueued(q.id, { status: "failed", error: errorMessage(err, "The server refused this sale.") });
        }
      }
    } finally {
      busy.current = false;
      setSending(false);
    }
    if (sent || approvals) {
      const parts = [sent ? `${sent} offline sale${sent === 1 ? "" : "s"} sent` : "", approvals ? `${approvals} waiting for discount approval` : ""];
      flash(parts.filter(Boolean).join(" · "));
      router.refresh();
    }
  }, [userId, flash, router]);

  useEffect(() => {
    const onOnline = () => void sendAll();
    const onVisible = () => {
      if (document.visibilityState === "visible") void sendAll();
    };
    const first = setTimeout(() => void sendAll(), 1500);
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    const timer = setInterval(() => void sendAll(), 20_000);
    return () => {
      clearTimeout(first);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(timer);
    };
  }, [sendAll]);

  const waiting = queue.filter((q) => q.status === "waiting");
  const failed = queue.filter((q) => q.status === "failed");
  if (online && queue.length === 0) return null;

  const tone = failed.length ? "red" : online ? "accent" : "amber";
  const message = !online
    ? `No network. ${waiting.length ? `${waiting.length} sale${waiting.length === 1 ? "" : "s"} saved on this device, ` : "Sales are saved on this device and "}sent when the network is back.`
    : sending
      ? `Sending ${waiting.length} offline sale${waiting.length === 1 ? "" : "s"}…`
      : failed.length
        ? `${failed.length} offline sale${failed.length === 1 ? "" : "s"} could not be saved. Please check.`
        : `${waiting.length} offline sale${waiting.length === 1 ? "" : "s"} waiting to send.`;

  return (
    <div className="mb-4">
      <div
        className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] px-3.5 py-2.5 text-[13px] font-medium"
        style={{ background: `var(--${tone}-weak)`, color: tone === "accent" ? "var(--accent-text)" : `var(--${tone})` }}
        role="status"
      >
        <span>{message}</span>
        <span className="flex gap-3">
          {online && waiting.length > 0 && !sending && (
            <button type="button" onClick={() => void sendAll()} className="font-semibold underline">
              Send now
            </button>
          )}
          {queue.length > 0 && (
            <button type="button" onClick={() => setOpen((v) => !v)} className="font-semibold underline">
              {open ? "Hide" : "See sales"}
            </button>
          )}
        </span>
      </div>
      {open && queue.length > 0 && (
        <div className="mt-2 overflow-hidden rounded-[10px] border border-border bg-surface">
          {queue.map((q) => (
            <div key={q.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border-2 px-3.5 py-2.5 text-[13px] last:border-b-0">
              <div className="min-w-0">
                <div className="font-semibold">
                  {formatMoney(q.total)} · {new Date(q.input.soldAt ?? q.createdAt).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" })}
                </div>
                <div className="truncate text-text-2">{q.label}</div>
                {q.status === "failed" && <div className="text-red">{q.error}</div>}
              </div>
              {q.status === "failed" && (
                <span className="flex gap-3 text-[12.5px] font-semibold">
                  <button
                    type="button"
                    onClick={() => {
                      updateQueued(q.id, { status: "waiting", error: undefined });
                      void sendAll();
                    }}
                    className="text-accent-text"
                  >
                    Try again
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (confirm("Remove this sale from this device? It will not be recorded.")) removeQueued(q.id);
                    }}
                    className="text-red"
                  >
                    Remove
                  </button>
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
