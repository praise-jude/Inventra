// Small presentational pieces shared by the Developers pages and the
// platform admin's API tab.

export function StatCard({ label, value, hint, tone }: { label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: "red" | "amber" | "green" }) {
  const color = tone === "red" ? "var(--red)" : tone === "amber" ? "var(--amber)" : tone === "green" ? "var(--green)" : "var(--text)";
  return (
    <div className="rounded-2xl border border-border bg-surface p-4 shadow-[var(--shadow-sm)]">
      <div className="text-[11.5px] font-bold uppercase tracking-[0.03em] text-muted">{label}</div>
      <div className="mt-1 text-[22px] font-bold" style={{ color }}>
        {value}
      </div>
      {hint && <div className="mt-0.5 text-[12px] text-text-2">{hint}</div>}
    </div>
  );
}

export function Meter({ label, used, limit, format = (n: number) => n.toLocaleString() }: { label: string; used: number; limit: number; format?: (n: number) => string }) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const color = pct >= 90 ? "var(--red)" : pct >= 70 ? "var(--amber)" : "var(--green)";
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-[12.5px]">
        <span className="font-semibold">{label}</span>
        <span className="font-mono text-text-2">
          {format(used)} / {format(limit)}
        </span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-border-2" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className="h-full rounded-full transition-[width]" style={{ width: `${pct}%`, background: color }} />
      </div>
    </div>
  );
}

export function Panel({ title, action, children, className = "" }: { title?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <div className={`rounded-2xl border border-border bg-surface shadow-[var(--shadow-sm)] ${className}`}>
      {(title || action) && (
        <div className="flex items-center justify-between gap-3 border-b border-border-2 px-5 py-3.5">
          <div className="text-[13.5px] font-bold">{title}</div>
          {action}
        </div>
      )}
      {children}
    </div>
  );
}

export function EnvBadge({ env }: { env: string | null }) {
  const test = env === "test";
  return (
    <span className={`rounded-[6px] px-1.5 py-px text-[10.5px] font-bold uppercase ${test ? "bg-amber-weak text-amber" : "bg-green-weak text-green"}`}>
      {test ? "Sandbox" : "Live"}
    </span>
  );
}

export function naira(n: number) {
  return `₦${n.toLocaleString("en-NG", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

export function formatBytes(n: number) {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(n % 1024 ** 3 ? 1 : 0)} GB`;
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2)} MB`;
  return `${Math.round(n / 1024)} KB`;
}

export function shortDate(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}
