"use client";

import { useEffect, useState } from "react";
import { useToast } from "@/components/app/ToastProvider";
import { Button } from "@/components/ui/Button";
import { getReminderInfo, logWhatsappReminder, sendReminderNow, setRemindersPaused, type ReminderInfo } from "@/lib/actions/debt-reminders";
import { errorMessage } from "@/lib/user-error";

// Reminder tools on an unpaid customer: WhatsApp from the owner's own phone
// (free), email/SMS reminder, and the customer's personal payment link.
export function DebtReminderBox({ debtorId }: { debtorId: string }) {
  const flash = useToast();
  const [info, setInfo] = useState<ReminderInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getReminderInfo(debtorId)
      .then((i) => !cancelled && setInfo(i))
      .catch((e) => !cancelled && setError(errorMessage(e, "Reminders aren't available.")));
    return () => {
      cancelled = true;
    };
  }, [debtorId]);

  if (error) return <p className="mb-5 text-[12.5px] text-muted">{error}</p>;
  if (!info) return null;

  async function send() {
    setBusy(true);
    try {
      const { channels } = await sendReminderNow(debtorId);
      flash(`Reminder sent by ${channels.join(" and ")}`);
      setInfo(await getReminderInfo(debtorId));
    } catch (e) {
      flash(errorMessage(e, "Could not send."));
    } finally {
      setBusy(false);
    }
  }

  async function togglePause() {
    await setRemindersPaused(debtorId, !info!.paused);
    setInfo({ ...info!, paused: !info!.paused });
  }

  return (
    <div className="mb-5 rounded-xl border border-border bg-surface-2 p-3.5">
      <div className="mb-1 text-[13px] font-bold">Remind &amp; collect</div>
      <p className="mb-2.5 text-[12px] text-muted">
        {info.lastRemindedAt ? `Last reminded ${new Date(info.lastRemindedAt).toLocaleDateString()} · ${info.reminderCount} sent` : "No reminder sent yet."}
      </p>
      <div className="flex flex-wrap gap-2">
        {info.whatsappUrl && (
          <a
            href={info.whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => void logWhatsappReminder(debtorId)}
            className="inline-flex h-[40px] items-center rounded-[9px] bg-[#25D366] px-3.5 text-[13px] font-semibold text-white"
          >
            WhatsApp reminder
          </a>
        )}
        {info.canEmail && (
          <Button type="button" variant="secondary" onClick={send} loading={busy}>
            Email reminder
          </Button>
        )}
        <Button
          type="button"
          variant="secondary"
          onClick={() => navigator.clipboard?.writeText(info.payLink).then(() => flash("Payment link copied"))}
        >
          Copy payment link
        </Button>
      </div>
      <label className="mt-3 flex items-center gap-2 text-[12.5px] text-text-2">
        <input type="checkbox" checked={info.paused} onChange={togglePause} /> Don&apos;t send automatic reminders to this customer
      </label>
    </div>
  );
}
