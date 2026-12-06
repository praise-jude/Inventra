"use client";

import { useState } from "react";
import { useToast } from "@/components/app/ToastProvider";
import { Button } from "@/components/ui/Button";
import { saveAutoReminderSettings, type AutoReminderSettings } from "@/lib/actions/debt-reminders";
import { errorMessage } from "@/lib/user-error";

export function AutoRemindersCard({ initial }: { initial: AutoReminderSettings }) {
  const flash = useToast();
  const [s, setS] = useState(initial);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      await saveAutoReminderSettings(s);
      flash(s.autoEnabled ? "Automatic reminders are on" : "Automatic reminders are off");
      setOpen(false);
    } catch (e) {
      flash(errorMessage(e, "Could not save."));
    } finally {
      setBusy(false);
    }
  }

  const num = "h-9 w-16 rounded-[8px] border border-border bg-surface px-2 text-[13px]";
  return (
    <div className="mb-4 rounded-2xl border border-border bg-surface px-4 py-3 shadow-[var(--shadow-sm)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[13.5px]">
          <b>Automatic debt reminders:</b>{" "}
          {initial.autoEnabled ? `on, every ${initial.everyDays} days, up to ${initial.maxReminders} times` : "off"}
          <span className="block text-[12px] text-muted">Customers get a polite email (and text on Premium with SMS set up) with a link to pay online.</span>
        </div>
        <Button variant="secondary" onClick={() => setOpen((o) => !o)}>
          {open ? "Close" : "Change"}
        </Button>
      </div>
      {open && (
        <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-border-2 pt-3 text-[13px]">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={s.autoEnabled} onChange={(e) => setS({ ...s, autoEnabled: e.target.checked })} /> Send automatically
          </label>
          <label className="flex items-center gap-2">
            every <input type="number" min={1} max={60} value={s.everyDays} onChange={(e) => setS({ ...s, everyDays: Number(e.target.value) })} className={num} /> days
          </label>
          <label className="flex items-center gap-2">
            stop after <input type="number" min={1} max={20} value={s.maxReminders} onChange={(e) => setS({ ...s, maxReminders: Number(e.target.value) })} className={num} /> reminders
          </label>
          <Button onClick={save} loading={busy}>
            Save
          </Button>
        </div>
      )}
    </div>
  );
}
