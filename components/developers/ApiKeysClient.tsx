"use client";

import { useState } from "react";
import { createApiKey, listApiKeys, revokeApiKey } from "@/lib/actions/api-keys";
import type { ApiKeyRow } from "@/lib/api-keys-service";
import { LEGACY_API_SCOPES, isLegacyScope, type ApiScope } from "@/lib/api-scopes";
import { SERVICES, SERVICE_CATEGORIES, serviceByKey } from "@/lib/api-platform/catalog";
import { useToast } from "@/components/app/ToastProvider";
import { EnvBadge, shortDate } from "@/components/developers/shared";
import { errorMessage } from "@/lib/user-error";

const LEGACY_LABELS: Record<string, string> = {
  "products:read": "Read products",
  "products:write": "Create products",
  "sales:read": "Read sales",
  "sales:write": "Create sales",
  "customers:read": "Read customers",
};

function scopeLabel(scope: string) {
  return LEGACY_LABELS[scope] ?? serviceByKey(scope)?.name ?? scope;
}

export function ApiKeysClient({ initialKeys, canUseCoreData }: { initialKeys: ApiKeyRow[]; canUseCoreData: boolean }) {
  const flash = useToast();
  const [keys, setKeys] = useState(initialKeys);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [environment, setEnvironment] = useState<"live" | "test">("test");
  const [scopes, setScopes] = useState<ApiScope[]>([]);
  const [creating, setCreating] = useState(false);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);

  const toggle = (scope: ApiScope) => setScopes((s) => (s.includes(scope) ? s.filter((x) => x !== scope) : [...s, scope]));
  const allPlatform = SERVICES.every((s) => scopes.includes(s.key));

  async function handleCreate() {
    setCreating(true);
    try {
      const chosen = environment === "test" ? scopes.filter((s) => !isLegacyScope(s)) : scopes;
      const result = await createApiKey(name, chosen, environment);
      setRevealedKey(result.rawKey);
      setName("");
      setScopes([]);
      setShowForm(false);
      setKeys(await listApiKeys());
    } catch (err) {
      flash(errorMessage(err, "Could not create the API key."));
    } finally {
      setCreating(false);
    }
  }

  async function handleRevoke(id: string) {
    if (!window.confirm("Revoke this API key? Anything using it will stop working immediately.")) return;
    try {
      await revokeApiKey(id);
      setKeys((prev) => prev.map((k) => (k.id === id ? { ...k, revokedAt: new Date().toISOString() } : k)));
      flash("API key revoked.");
    } catch (err) {
      flash(errorMessage(err, "Could not revoke this key."));
    }
  }

  const chip = (scope: ApiScope, label: string, disabled = false) => (
    <button
      key={scope}
      type="button"
      disabled={disabled}
      aria-pressed={scopes.includes(scope)}
      onClick={() => toggle(scope)}
      className={`rounded-full border px-3 py-1.5 text-[12px] font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${
        scopes.includes(scope) ? "border-accent bg-accent-weak text-accent-text" : "border-border bg-surface text-text-2"
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className="flex flex-col gap-4">
      {revealedKey && (
        <div className="rounded-2xl border border-accent bg-accent-weak p-4">
          <div className="mb-1.5 text-[13.5px] font-bold text-accent-text">Your new API key</div>
          <div className="mb-2 text-[12.5px] text-text-2">Copy it now. For your security it won&apos;t be shown again.</div>
          <div className="flex items-center gap-2">
            <code className="flex-1 overflow-x-auto rounded-[8px] border border-border bg-surface px-3 py-2 font-mono text-[12.5px]">{revealedKey}</code>
            <button
              onClick={() => {
                navigator.clipboard.writeText(revealedKey);
                flash("Copied to clipboard.");
              }}
              className="h-9 rounded-[8px] bg-accent px-3 text-[12.5px] font-semibold text-white"
            >
              Copy
            </button>
          </div>
          <button onClick={() => setRevealedKey(null)} className="mt-3 text-[12.5px] font-semibold text-text-2">
            Done, I&apos;ve saved it
          </button>
        </div>
      )}

      <div className="rounded-2xl border border-border bg-surface shadow-[var(--shadow-sm)]">
        <div className="flex items-center justify-between border-b border-border-2 px-5 py-4">
          <div className="text-[13.5px] font-bold">API keys</div>
          <button onClick={() => setShowForm((v) => !v)} className="h-[33px] rounded-[8px] bg-accent px-3 text-[12.5px] font-semibold text-white">
            + New API key
          </button>
        </div>

        {showForm && (
          <div className="flex flex-col gap-4 border-b border-border-2 px-5 py-4">
            <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
              <div>
                <label htmlFor="key-name" className="mb-1 block text-[11.5px] font-semibold text-muted">
                  Name
                </label>
                <input
                  id="key-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Online store backend"
                  className="h-9 w-full rounded-[8px] border border-border bg-surface px-2.5 text-[13px] outline-none focus:border-accent"
                />
              </div>
              <div>
                <div className="mb-1 block text-[11.5px] font-semibold text-muted">Environment</div>
                <div className="flex rounded-[8px] border border-border p-0.5" role="radiogroup" aria-label="Environment">
                  {(["test", "live"] as const).map((env) => (
                    <button
                      key={env}
                      type="button"
                      role="radio"
                      aria-checked={environment === env}
                      onClick={() => setEnvironment(env)}
                      className={`h-8 rounded-[6px] px-3 text-[12.5px] font-semibold ${environment === env ? "bg-accent text-white" : "text-text-2"}`}
                    >
                      {env === "test" ? "Sandbox" : "Live"}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="text-[12px] text-text-2">
              {environment === "test"
                ? "Sandbox keys are free: nothing is charged, no SMS or email is sent, and your stock and customers are never changed."
                : "Live keys count towards your plan's monthly calls, and pay-per-use APIs are charged to your wallet."}
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11.5px] font-semibold text-muted">APIs this key can use</span>
                <button
                  type="button"
                  onClick={() => setScopes((s) => (allPlatform ? s.filter(isLegacyScope) : [...new Set([...s, ...SERVICES.map((x) => x.key)])]))}
                  className="text-[12px] font-semibold text-accent-text"
                >
                  {allPlatform ? "Clear all" : "Select all APIs"}
                </button>
              </div>
              <div className="flex flex-col gap-3">
                {SERVICE_CATEGORIES.map((cat) => (
                  <div key={cat}>
                    <div className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.03em] text-faint">{cat}</div>
                    <div className="flex flex-wrap gap-2">{SERVICES.filter((s) => s.category === cat).map((s) => chip(s.key, `${s.icon} ${s.name}`))}</div>
                  </div>
                ))}
                <div>
                  <div className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.03em] text-faint">
                    Core data {environment === "test" ? "(live keys only)" : !canUseCoreData ? "(Premium)" : ""}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {LEGACY_API_SCOPES.map((s) => chip(s, LEGACY_LABELS[s], environment === "test" || !canUseCoreData))}
                  </div>
                </div>
              </div>
            </div>
            <button
              onClick={handleCreate}
              disabled={creating || !name.trim() || scopes.filter((s) => environment === "live" || !isLegacyScope(s)).length === 0}
              className="h-9 w-fit rounded-[8px] bg-accent px-3.5 text-[12.5px] font-semibold text-white disabled:opacity-50"
            >
              {creating ? "Creating…" : `Create ${environment === "test" ? "sandbox" : "live"} key`}
            </button>
          </div>
        )}

        {keys.length === 0 ? (
          <div className="px-5 py-8 text-center text-[13px] text-muted">No API keys yet. Start with a sandbox key.</div>
        ) : (
          <div className="divide-y divide-border-2">
            {keys.map((k) => (
              <div key={k.id} className="flex items-center justify-between gap-3 px-5 py-3.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] font-semibold">{k.name}</span>
                    <EnvBadge env={k.environment} />
                    {k.revokedAt && <span className="rounded-[6px] bg-red-weak px-1.5 py-px text-[10.5px] font-bold text-red">Revoked</span>}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted">
                    <code className="font-mono">{k.keyPrefix}…</code>
                    <span>Created {shortDate(k.createdAt)}</span>
                    <span>Last used {shortDate(k.lastUsedAt)}</span>
                  </div>
                  <div className="mt-1 text-[11.5px] text-text-2">{k.scopes.map(scopeLabel).join(" · ")}</div>
                </div>
                {!k.revokedAt && (
                  <button onClick={() => handleRevoke(k.id)} className="flex-shrink-0 text-[12.5px] font-semibold text-red">
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
