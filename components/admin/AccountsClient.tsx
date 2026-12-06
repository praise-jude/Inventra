"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/app/ToastProvider";
import { deleteOrganizations, setOrganizationSuspended } from "@/lib/actions/platform-admin";
import type { AdminAccountRow } from "@/lib/queries/platform-analytics";
import { shortDate } from "@/components/developers/shared";
import { errorMessage } from "@/lib/user-error";

export function AccountsClient({ rows }: { rows: AdminAccountRow[] }) {
  const router = useRouter();
  const flash = useToast();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<{ ids: string[]; label: string; expected: string } | null>(null);
  const [typed, setTyped] = useState("");

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const deletable = rows.filter((r) => !r.paying);
  const allSelected = deletable.length > 0 && deletable.every((r) => selected.has(r.orgId));

  async function suspend(r: AdminAccountRow, on: boolean) {
    const reason = on ? window.prompt(`Suspend ${r.name}? All ${r.members} member(s) will be logged out and blocked.\n\nReason (optional, shown to them on API calls):`, "") : "";
    if (on && reason === null) return;
    setBusy(true);
    try {
      await setOrganizationSuspended(r.orgId, on, reason ?? "");
      flash(on ? `${r.name} suspended.` : `${r.name} restored.`);
      router.refresh();
    } catch (err) {
      flash(errorMessage(err, "Something went wrong."));
    } finally {
      setBusy(false);
    }
  }

  async function runDelete() {
    if (!confirming) return;
    setBusy(true);
    try {
      const res = await deleteOrganizations(confirming.ids, typed);
      const skippedNote = res.skipped.length ? ` ${res.skipped.length} skipped: ${res.skipped.map((s) => `${s.name} (${s.reason})`).join("; ")}` : "";
      flash(`${res.deleted} business${res.deleted === 1 ? "" : "es"} moved to the recycle bin.${skippedNote}`);
      setConfirming(null);
      setTyped("");
      setSelected(new Set());
      router.refresh();
    } catch (err) {
      flash(errorMessage(err, "Could not delete."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {selected.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-2 bg-red-weak px-5 py-3 text-[13px]">
          <span>
            <strong>{selected.size}</strong> selected
          </span>
          <button
            disabled={busy}
            onClick={() => setConfirming({ ids: [...selected], label: `${selected.size} businesses`, expected: selected.size === 1 ? rows.find((r) => selected.has(r.orgId))!.name : "DELETE" })}
            className="h-8 rounded-[8px] bg-red px-3 text-[12.5px] font-semibold text-white disabled:opacity-60"
          >
            Delete selected…
          </button>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[980px] text-[12.5px]">
          <thead>
            <tr className="text-left text-[11px] font-bold uppercase tracking-[0.03em] text-muted">
              <th className="px-5 py-2.5">
                <input
                  type="checkbox"
                  aria-label="Select all deletable businesses"
                  checked={allSelected}
                  onChange={() => setSelected(allSelected ? new Set() : new Set(deletable.map((r) => r.orgId)))}
                />
              </th>
              <th className="px-3 py-2.5">Business</th>
              <th className="px-3 py-2.5">Plan</th>
              <th className="px-3 py-2.5 text-right">Members</th>
              <th className="px-3 py-2.5 text-right">Sales</th>
              <th className="px-3 py-2.5 text-right">Products</th>
              <th className="px-3 py-2.5">Last activity</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-5 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const suspended = r.members > 0 && r.suspendedMembers === r.members;
              return (
                <tr key={r.orgId} className="border-t border-border-2">
                  <td className="px-5 py-2.5">
                    <input
                      type="checkbox"
                      aria-label={`Select ${r.name}`}
                      disabled={r.paying}
                      title={r.paying ? "Paying customers can't be deleted" : undefined}
                      checked={selected.has(r.orgId)}
                      onChange={() => toggle(r.orgId)}
                    />
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="font-semibold">{r.name}</div>
                    <div className="text-text-2">{r.ownerEmail ?? "No owner"}</div>
                  </td>
                  <td className="px-3 py-2.5">
                    <span className="capitalize">{r.appPlan}</span>
                    {r.apiPlan !== "free" && <span className="text-text-2"> · API {r.apiPlan}</span>}
                    {r.paying && <div className="text-[11px] font-semibold text-green">Paying</div>}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono">{r.members}</td>
                  <td className="px-3 py-2.5 text-right font-mono">{r.sales.toLocaleString()}</td>
                  <td className="px-3 py-2.5 text-right font-mono">{r.products.toLocaleString()}</td>
                  <td className="px-3 py-2.5">
                    <div>{r.lastActivityAt ? shortDate(r.lastActivityAt) : "Never"}</div>
                    <div className={`text-[11.5px] ${(r.daysInactive ?? 0) >= 90 ? "text-red" : (r.daysInactive ?? 0) >= 30 ? "text-amber" : "text-text-2"}`}>
                      {r.daysInactive === 0 ? "Active today" : `${r.daysInactive} days ago`}
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    {suspended ? (
                      <span className="rounded-[6px] bg-red-weak px-1.5 py-px text-[11px] font-bold text-red">Suspended</span>
                    ) : (
                      <span className="rounded-[6px] bg-green-weak px-1.5 py-px text-[11px] font-bold text-green">Active</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-5 py-2.5 text-right">
                    <button disabled={busy} onClick={() => suspend(r, !suspended)} className={`mr-3 text-[12.5px] font-semibold disabled:opacity-50 ${suspended ? "text-accent-text" : "text-amber"}`}>
                      {suspended ? "Restore" : "Suspend"}
                    </button>
                    <button
                      disabled={busy || r.paying}
                      title={r.paying ? "Cancel their subscription first" : undefined}
                      onClick={() => setConfirming({ ids: [r.orgId], label: r.name, expected: r.name })}
                      className="text-[12.5px] font-semibold text-red disabled:opacity-40"
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={9} className="px-5 py-10 text-center text-muted">
                  No businesses match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {confirming && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(15,20,32,.5)] p-4" role="dialog" aria-modal="true" aria-labelledby="del-title">
          <div className="w-full max-w-[460px] rounded-2xl border border-border bg-surface p-6 shadow-[var(--shadow-lg)]">
            <h2 id="del-title" className="text-[17px] font-bold text-red">
              Move {confirming.label} to the recycle bin?
            </h2>
            <p className="mt-2 text-[13px] text-text-2">
              Every member is locked out straight away. You can restore everything from the Recycle bin for 30 days; after that all data and logins are permanently deleted. Businesses that are still paying are skipped.
            </p>
            <label htmlFor="confirm-delete" className="mt-4 block text-[12.5px] font-semibold">
              Type <code className="rounded bg-hover px-1">{confirming.expected}</code> to confirm
            </label>
            <input
              id="confirm-delete"
              autoFocus
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              className="mt-1.5 h-9 w-full rounded-[8px] border border-border bg-surface px-2.5 text-[13px] outline-none focus:border-red"
            />
            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => {
                  setConfirming(null);
                  setTyped("");
                }}
                className="h-9 rounded-[8px] border border-border px-3.5 text-[13px] font-semibold"
              >
                Cancel
              </button>
              <button
                disabled={busy || typed.trim() !== confirming.expected}
                onClick={runDelete}
                className="h-9 rounded-[8px] bg-red px-3.5 text-[13px] font-semibold text-white disabled:opacity-50"
              >
                {busy ? "Moving…" : "Move to recycle bin"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
