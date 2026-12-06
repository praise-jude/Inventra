"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/app/ToastProvider";
import { sendBroadcast, sendTestBroadcast } from "@/lib/actions/platform-admin";
import { errorMessage } from "@/lib/user-error";

const LABELS: Record<string, string> = {
  all: "All business owners",
  active: "Active in the last 30 days",
  inactive: "Inactive for 30+ days",
  free: "Free plan",
  paying: "Paying customers",
};

export function BroadcastClient({ counts }: { counts: Record<string, number> }) {
  const router = useRouter();
  const flash = useToast();
  const [audience, setAudience] = useState("all");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const count = counts[audience] ?? 0;
  const ready = subject.trim().length > 0 && body.trim().length > 0;
  const field = "w-full rounded-[8px] border border-border bg-surface px-2.5 text-[13px] outline-none focus:border-accent";

  async function test() {
    setBusy(true);
    try {
      await sendTestBroadcast(subject, body);
      flash("Test email sent to you.");
    } catch (err) {
      flash(errorMessage(err, "Could not send the test."));
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    if (window.prompt(`This emails ${count} business owner(s) now and can't be recalled.\n\nType SEND to confirm:`) !== "SEND") return;
    setBusy(true);
    try {
      const res = await sendBroadcast(subject, body, audience, "SEND");
      flash(`Sent to ${res.sent}${res.failed ? `, ${res.failed} failed` : ""}.`);
      setSubject("");
      setBody("");
      router.refresh();
    } catch (err) {
      flash(errorMessage(err, "Could not send."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 p-5">
      <label className="text-[12px] font-semibold text-muted">
        Send to
        <select value={audience} onChange={(e) => setAudience(e.target.value)} className={`${field} mt-1 h-9`}>
          {Object.entries(LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v} ({counts[k] ?? 0})
            </option>
          ))}
        </select>
      </label>
      <label className="text-[12px] font-semibold text-muted">
        Subject
        <input value={subject} maxLength={150} onChange={(e) => setSubject(e.target.value)} className={`${field} mt-1 h-9`} />
      </label>
      <label className="text-[12px] font-semibold text-muted">
        Message
        <textarea value={body} rows={9} onChange={(e) => setBody(e.target.value)} className={`${field} mt-1 py-2 leading-relaxed`} />
      </label>
      <p className="text-[12px] text-muted">An unsubscribe link is added automatically. People who unsubscribed are left out of the counts above.</p>
      <div className="flex flex-wrap gap-2">
        <button disabled={busy || !ready} onClick={test} className="h-9 rounded-[8px] border border-border px-3.5 text-[13px] font-semibold disabled:opacity-50">
          Send me a test
        </button>
        <button disabled={busy || !ready || count === 0} onClick={send} className="h-9 rounded-[8px] bg-accent px-3.5 text-[13px] font-semibold text-white disabled:opacity-50">
          Send to {count}
        </button>
      </div>
    </div>
  );
}
