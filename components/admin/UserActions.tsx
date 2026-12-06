"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/app/ToastProvider";
import { deleteUser, suspendUser, unsuspendUser } from "@/lib/actions/platform-admin";
import { errorMessage } from "@/lib/user-error";

export function UserActions({ userId, email, suspended, isOwner }: { userId: string; email: string; suspended: boolean; isOwner: boolean }) {
  const router = useRouter();
  const flash = useToast();
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<void>, ok: string) {
    setBusy(true);
    try {
      await fn();
      flash(ok);
      router.refresh();
    } catch (err) {
      flash(errorMessage(err, "Something went wrong."));
    } finally {
      setBusy(false);
    }
  }

  function onSuspend() {
    const reason = window.prompt(`Suspend ${email}? They'll be logged out and blocked from signing in.\n\nReason (optional):`, "");
    if (reason === null) return;
    void run(() => suspendUser(userId, reason), "User suspended.");
  }

  function onDelete() {
    if (isOwner) {
      flash("This user owns a business. Delete the business from Accounts instead.");
      return;
    }
    const typed = window.prompt(`Permanently delete ${email}? This can't be undone.\n\nType their email to confirm:`, "");
    if (typed === null) return;
    void run(() => deleteUser(userId, typed), "User deleted.");
  }

  return (
    <div className="flex justify-end gap-3 whitespace-nowrap">
      {suspended ? (
        <button disabled={busy} onClick={() => run(() => unsuspendUser(userId), "User restored.")} className="text-[12.5px] font-semibold text-accent-text disabled:opacity-50">
          Restore
        </button>
      ) : (
        <button disabled={busy} onClick={onSuspend} className="text-[12.5px] font-semibold text-amber disabled:opacity-50">
          Suspend
        </button>
      )}
      <button disabled={busy} onClick={onDelete} className="text-[12.5px] font-semibold text-red disabled:opacity-50">
        Delete
      </button>
    </div>
  );
}
