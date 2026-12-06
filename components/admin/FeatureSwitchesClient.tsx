"use client";

import { useState } from "react";
import { useToast } from "@/components/app/ToastProvider";
import { setFeatureFlag } from "@/lib/actions/platform-admin";
import { FEATURE_FLAGS, FLAG_GROUPS } from "@/lib/feature-flags";
import { errorMessage } from "@/lib/user-error";

export interface FlagState {
  enabled: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}

export function Switch({ checked, disabled, onChange, label }: { checked: boolean; disabled?: boolean; onChange: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${checked ? "bg-green" : "bg-border"}`}
    >
      <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? "translate-x-[22px]" : "translate-x-[2px]"}`} />
    </button>
  );
}

const GROUP_NOTES: Record<string, string> = {
  Platform: "Switching these off takes effect within about 30 seconds.",
  "App modules": "Hides the module from the website app's sidebar and blocks its pages. The mobile app isn't affected yet.",
  APIs: "A switched-off API answers every call with 'temporarily unavailable'. Sandbox and live keys alike.",
};

export function FeatureSwitchesClient({ initial }: { initial: Record<string, FlagState> }) {
  const flash = useToast();
  const [flags, setFlags] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);

  async function toggle(key: string, label: string) {
    const next = !(flags[key]?.enabled ?? true);
    if (!next && !window.confirm(`Turn OFF "${label}" for everyone?`)) return;
    setBusy(key);
    setFlags((f) => ({ ...f, [key]: { enabled: next, updatedAt: new Date().toISOString(), updatedBy: "you" } }));
    try {
      await setFeatureFlag(key, next);
      flash(`${label} is now ${next ? "ON" : "OFF"}.`);
    } catch (err) {
      setFlags((f) => ({ ...f, [key]: { ...f[key], enabled: !next } }));
      flash(errorMessage(err, "Could not save the switch."));
    } finally {
      setBusy(null);
    }
  }

  const offCount = FEATURE_FLAGS.filter((f) => flags[f.key]?.enabled === false).length;

  return (
    <div className="flex flex-col gap-5">
      <div className="text-[13px] text-text-2">
        {offCount === 0 ? "Everything is switched on." : `${offCount} feature${offCount === 1 ? " is" : "s are"} switched off.`} Every change is recorded in the Activity log.
      </div>
      {FLAG_GROUPS.map((group) => (
        <section key={group} className="rounded-2xl border border-border bg-surface shadow-[var(--shadow-sm)]" aria-labelledby={`grp-${group}`}>
          <div className="border-b border-border-2 px-5 py-3.5">
            <h2 id={`grp-${group}`} className="text-[14px] font-bold">
              {group}
            </h2>
            <p className="mt-0.5 text-[12px] text-muted">{GROUP_NOTES[group]}</p>
          </div>
          <ul className="divide-y divide-border-2">
            {FEATURE_FLAGS.filter((f) => f.group === group).map((f) => {
              const state = flags[f.key];
              const on = state?.enabled ?? true;
              return (
                <li key={f.key} className="flex items-center justify-between gap-4 px-5 py-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-[13.5px] font-semibold">
                      {f.label}
                      {!on && <span className="rounded-[6px] bg-red-weak px-1.5 py-px text-[10.5px] font-bold text-red">OFF</span>}
                    </div>
                    <div className="text-[12.5px] text-text-2">{f.description}</div>
                    {state?.updatedBy && (
                      <div className="mt-0.5 text-[11px] text-faint">
                        Changed by {state.updatedBy}
                        {state.updatedAt ? ` · ${new Date(state.updatedAt).toLocaleString()}` : ""}
                      </div>
                    )}
                  </div>
                  <Switch checked={on} disabled={busy === f.key} onChange={() => toggle(f.key, f.label)} label={`${f.label} ${on ? "on" : "off"}`} />
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
