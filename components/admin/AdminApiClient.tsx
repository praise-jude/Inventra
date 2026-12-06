"use client";

import { Fragment, useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/app/ToastProvider";
import { adjustOrgWallet, setOrgApiPlan, suspendOrgApi, unsuspendOrgApi } from "@/lib/actions/platform-admin";
import { API_PLANS } from "@/lib/api-platform/plans";
import type { ApiPlatformAdminStats } from "@/lib/queries/platform-analytics";
import { naira, shortDate } from "@/components/developers/shared";
import { errorMessage } from "@/lib/user-error";

type Account = ApiPlatformAdminStats["accounts"][number];

export function AdminApiClient({ accounts }: { accounts: Account[] }) {
  const router = useRouter();
  const flash = useToast();
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState("starter");
  const [months, setMonths] = useState(1);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");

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

  const input = "h-8 rounded-[8px] border border-border bg-surface px-2.5 text-[12.5px] outline-none focus:border-accent";
  const btn = "h-8 rounded-[8px] bg-accent px-3 text-[12px] font-semibold text-white disabled:opacity-60";

  if (accounts.length === 0) return <div className="px-5 py-8 text-center text-[13px] text-muted">No organizations use the API platform yet.</div>;

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[860px] text-[12.5px]">
        <thead>
          <tr className="text-left text-[11px] font-bold uppercase tracking-[0.03em] text-muted">
            <th className="px-5 py-2.5">Organization</th>
            <th className="px-3 py-2.5">Plan</th>
            <th className="px-3 py-2.5 text-right">Live calls (month)</th>
            <th className="px-3 py-2.5 text-right">Wallet</th>
            <th className="px-3 py-2.5">Status</th>
            <th className="px-5 py-2.5" />
          </tr>
        </thead>
        <tbody>
          {accounts.map((a) => (
            <Fragment key={a.orgId}>
              <tr className="border-t border-border-2">
                <td className="px-5 py-2.5">
                  <div className="font-semibold">{a.orgName}</div>
                  <div className="text-text-2">{a.ownerEmail ?? "—"}</div>
                </td>
                <td className="px-3 py-2.5">
                  <span className="capitalize">{a.planKey}</span>
                  {a.planKey !== "free" && <div className="text-text-2">until {shortDate(a.periodEnd)}</div>}
                </td>
                <td className="px-3 py-2.5 text-right font-mono">{a.callsThisMonth.toLocaleString()}</td>
                <td className="px-3 py-2.5 text-right font-mono">{naira(a.walletBalance)}</td>
                <td className="px-3 py-2.5">
                  {a.suspendedAt ? (
                    <span className="rounded-[6px] bg-red-weak px-1.5 py-px text-[11px] font-bold text-red">Suspended</span>
                  ) : (
                    <span className="rounded-[6px] bg-green-weak px-1.5 py-px text-[11px] font-bold text-green capitalize">{a.status}</span>
                  )}
                </td>
                <td className="px-5 py-2.5 text-right">
                  <button onClick={() => setOpen(open === a.orgId ? null : a.orgId)} className="text-[12.5px] font-semibold text-accent-text" aria-expanded={open === a.orgId}>
                    {open === a.orgId ? "Close" : "Manage"}
                  </button>
                </td>
              </tr>
              {open === a.orgId && (
                <tr className="bg-surface-2">
                  <td colSpan={6} className="px-5 py-4">
                    <div className="grid gap-4 md:grid-cols-3">
                      <div>
                        <div className="mb-1.5 text-[11.5px] font-bold uppercase text-muted">Set plan (no charge)</div>
                        <div className="flex flex-wrap gap-2">
                          <select value={plan} onChange={(e) => setPlan(e.target.value)} className={input} aria-label="Plan">
                            {API_PLANS.map((p) => (
                              <option key={p.key} value={p.key}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                          <input type="number" min={0} max={24} value={months} onChange={(e) => setMonths(Number(e.target.value))} className={`${input} w-[70px]`} aria-label="Months" />
                          <button disabled={busy} className={btn} onClick={() => run(() => setOrgApiPlan(a.orgId, plan, months), "Plan updated.")}>
                            Apply
                          </button>
                        </div>
                      </div>
                      <div>
                        <div className="mb-1.5 text-[11.5px] font-bold uppercase text-muted">Credit / debit wallet (₦)</div>
                        <div className="flex flex-wrap gap-2">
                          <input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="5000 or -500" className={`${input} w-[110px]`} aria-label="Amount" />
                          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reason" className={`${input} w-[130px]`} aria-label="Reason" />
                          <button
                            disabled={busy || !Number(amount)}
                            className={btn}
                            onClick={() =>
                              run(async () => {
                                await adjustOrgWallet(a.orgId, Number(amount), note);
                                setAmount("");
                                setNote("");
                              }, "Wallet adjusted.")
                            }
                          >
                            Apply
                          </button>
                        </div>
                      </div>
                      <div>
                        <div className="mb-1.5 text-[11.5px] font-bold uppercase text-muted">API access</div>
                        {a.suspendedAt ? (
                          <button disabled={busy} className={btn} onClick={() => run(() => unsuspendOrgApi(a.orgId), "API access restored.")}>
                            Restore access
                          </button>
                        ) : (
                          <div className="flex flex-wrap gap-2">
                            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason shown to them" className={`${input} w-[170px]`} aria-label="Suspension reason" />
                            <button
                              disabled={busy}
                              className="h-8 rounded-[8px] border border-border bg-surface px-3 text-[12px] font-semibold text-red disabled:opacity-60"
                              onClick={() => window.confirm(`Suspend all API access for ${a.orgName}?`) && run(() => suspendOrgApi(a.orgId, reason), "API access suspended.")}
                            >
                              Suspend
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
