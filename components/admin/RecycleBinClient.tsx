"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/app/ToastProvider";
import { restoreOrganization } from "@/lib/actions/platform-admin";
import { errorMessage } from "@/lib/user-error";

export function RestoreButton({ orgId, name }: { orgId: string; name: string }) {
  const router = useRouter();
  const flash = useToast();
  const [busy, setBusy] = useState(false);

  async function restore() {
    if (!window.confirm(`Restore ${name}? Its members will be able to sign in again.`)) return;
    setBusy(true);
    try {
      await restoreOrganization(orgId);
      flash(`${name} restored.`);
      router.refresh();
    } catch (err) {
      flash(errorMessage(err, "Could not restore."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <button disabled={busy} onClick={restore} className="text-[12.5px] font-semibold text-accent-text disabled:opacity-50">
      {busy ? "Restoring…" : "Restore"}
    </button>
  );
}
