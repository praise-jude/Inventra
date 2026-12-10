"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/app/ToastProvider";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/developers/shared";
import { Switch } from "@/components/admin/FeatureSwitchesClient";
import { requestDoctorRun, setRepairSwitch } from "@/lib/actions/doctor";
import { REPAIR_SWITCHES, type CheckStatus, type DoctorState } from "@/lib/doctor-shared";
import { errorMessage } from "@/lib/user-error";

const STATUS: Record<CheckStatus, { label: string; color: string; bg: string; icon: string }> = {
  ok: { label: "Healthy", color: "var(--green)", bg: "var(--green-weak)", icon: "✓" },
  fixed: { label: "Repaired", color: "var(--accent-text)", bg: "var(--accent-weak)", icon: "🛠" },
  warn: { label: "Watching", color: "var(--amber)", bg: "var(--amber-weak)", icon: "!" },
  bad: { label: "Needs you", color: "var(--red)", bg: "var(--red-weak)", icon: "✕" },
  off: { label: "Switched off", color: "var(--muted)", bg: "var(--surface-2)", icon: "–" },
};

const ORDER = ["site", "database", "pages", "public", "memory", "jobs", "payments", "alerts", "errors", "cleanup"];

function ago(iso: string | null, nowMs: number): string {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((nowMs - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s} seconds ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} hour${h === 1 ? "" : "s"} ago`;
  return `${Math.round(h / 24)} days ago`;
}

function when(iso: string) {
  return new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

const KIND = {
  repair: { label: "Repaired", color: "var(--accent-text)" },
  problem: { label: "Problem", color: "var(--red)" },
  cleared: { label: "Back to normal", color: "var(--green)" },
} as const;

export function AutoRepairClient({ state, switches: initialSwitches }: { state: DoctorState | null; switches: Record<string, boolean> }) {
  const router = useRouter();
  const flash = useToast();
  const [switches, setSwitches] = useState(initialSwitches);
  const [busy, setBusy] = useState<string | null>(null);
  const [waitingSince, setWaitingSince] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [filter, setFilter] = useState<"all" | "repair" | "problem">("all");

  const lastRunMs = state?.lastRun ? new Date(state.lastRun).getTime() : 0;
  // Waiting for the requested run: until a newer result arrives (or 2 minutes pass).
  const checking = waitingSince !== null && lastRunMs <= waitingSince && nowMs - waitingSince < 120_000;

  // Keep "x minutes ago" current and pick up new results every 30 seconds
  // (every 3 seconds right after "Run checks now").
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    const t = setInterval(() => router.refresh(), checking ? 3000 : 30000);
    return () => clearInterval(t);
  }, [router, checking]);
  async function runNow() {
    setBusy("run");
    try {
      await requestDoctorRun();
      setWaitingSince(Date.now());
    } catch (err) {
      flash(errorMessage(err, "Could not start the checks."));
    } finally {
      setBusy(null);
    }
  }

  async function toggle(key: string, label: string) {
    const next = switches[key] === false;
    if (!next && !window.confirm(`Turn OFF "${label}"? Problems of this kind will then only be reported, not fixed.`)) return;
    setBusy(key);
    setSwitches((s) => ({ ...s, [key]: next }));
    try {
      await setRepairSwitch(key, next);
      flash(`${label}: ${next ? "ON" : "OFF"}`);
    } catch (err) {
      setSwitches((s) => ({ ...s, [key]: !next }));
      flash(errorMessage(err, "Could not save the switch."));
    } finally {
      setBusy(null);
    }
  }

  if (!state) {
    return (
      <Panel title="Auto-repair">
        <div className="px-5 py-10 text-center text-[13px] text-muted">
          Auto-repair hasn&apos;t reported yet. It runs on the Royalman server every 2 minutes; this page fills in after its first check.
        </div>
      </Panel>
    );
  }

  const stale = nowMs - lastRunMs > 6 * 60_000;
  const checks = ORDER.map((k) => [k, state.checks[k]] as const).filter(([, c]) => c);
  const worst = stale ? "bad" : checks.some(([, c]) => c.status === "bad") ? "bad" : checks.some(([, c]) => c.status === "warn") ? "warn" : "ok";
  const headline = stale
    ? "Auto-repair has stopped checking"
    : worst === "bad"
      ? "Something needs your attention"
      : worst === "warn"
        ? "Watching a possible problem"
        : "Everything is healthy";
  const since24h = state.history.filter((h) => h.kind === "repair" && nowMs - new Date(h.at).getTime() < 86_400_000).length;
  const history = state.history.filter((h) => filter === "all" || h.kind === filter);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-full text-[20px] font-bold" style={{ background: STATUS[worst].bg, color: STATUS[worst].color }}>
            {STATUS[worst].icon}
          </div>
          <div>
            <div className="text-[16px] font-bold">{headline}</div>
            <div className="text-[12.5px] text-text-2">
              Last check {ago(state.lastRun, nowMs)} · checks every 2 minutes · {since24h} repair{since24h === 1 ? "" : "s"} in the last 24 hours
              {stale && " · Check on the server: systemctl status inventra-doctor.timer"}
            </div>
          </div>
        </div>
        <Button onClick={runNow} loading={busy === "run" || checking}>
          {checking ? "Checking…" : "Run checks now"}
        </Button>
      </div>

      {state.problemsOpen.length > 0 && (
        <Panel title={`Needs your attention · ${state.problemsOpen.length}`}>
          <ul className="divide-y divide-border-2">
            {state.problemsOpen.map((p, i) => (
              <li key={i} className="px-5 py-3 text-[13px]">
                <div>{p.text}</div>
                <div className="mt-0.5 text-[11.5px] text-muted">Since {when(p.since)}</div>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <Panel title="What it checks">
        <ul className="divide-y divide-border-2">
          {checks.map(([key, c]) => (
            <li key={key} className="flex items-start gap-3 px-5 py-3">
              <span className="mt-0.5 inline-flex shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold" style={{ background: STATUS[c.status].bg, color: STATUS[c.status].color }}>
                {STATUS[c.status].label}
              </span>
              <div className="min-w-0">
                <div className="text-[13.5px] font-semibold">{c.title}</div>
                <div className="break-words text-[12.5px] text-text-2">{c.detail}</div>
              </div>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel title="What it may repair by itself">
        <div className="px-5 py-2.5 text-[12px] text-muted">Switch a repair off and that kind of problem is only reported to you (here and on Telegram), not fixed. Takes effect at the next check.</div>
        <ul className="divide-y divide-border-2">
          {REPAIR_SWITCHES.map((s) => {
            const on = switches[s.key] !== false;
            return (
              <li key={s.key} className="flex items-center justify-between gap-4 px-5 py-3">
                <div>
                  <div className="text-[13.5px] font-semibold">{s.label}</div>
                  <div className="text-[12px] text-text-2">{s.note}</div>
                </div>
                <Switch checked={on} disabled={busy === s.key} onChange={() => toggle(s.key, s.label)} label={s.label} />
              </li>
            );
          })}
        </ul>
      </Panel>

      <Panel
        title="Repair history"
        action={
          <div className="flex gap-1.5" role="group" aria-label="Show">
            {(["all", "repair", "problem"] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                aria-pressed={filter === f}
                className={`rounded-full border px-3 py-1 text-[12px] font-semibold ${filter === f ? "border-accent bg-accent-weak text-accent-text" : "border-border text-text-2"}`}
              >
                {f === "all" ? "Everything" : f === "repair" ? "Repairs" : "Problems"}
              </button>
            ))}
          </div>
        }
      >
        {history.length === 0 ? (
          <div className="px-5 py-10 text-center text-[13px] text-muted">Nothing yet. Repairs and problems will be listed here.</div>
        ) : (
          <ul className="divide-y divide-border-2">
            {history.slice(0, 200).map((h, i) => (
              <li key={i} className="flex gap-3 px-5 py-2.5 text-[12.5px]">
                <span className="w-[110px] shrink-0 text-muted">{when(h.at)}</span>
                <span className="w-[100px] shrink-0 font-semibold" style={{ color: KIND[h.kind]?.color }}>
                  {KIND[h.kind]?.label ?? h.kind}
                </span>
                <span className="min-w-0 break-words">{h.text}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
