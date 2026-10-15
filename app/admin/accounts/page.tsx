import Link from "next/link";
import { getAdminAccounts } from "@/lib/queries/platform-analytics";
import { AccountsClient } from "@/components/admin/AccountsClient";
import { Panel, StatCard } from "@/components/developers/shared";

export const dynamic = "force-dynamic";

const FILTERS = [
  { key: "all", label: "All businesses" },
  { key: "30", label: "Inactive 30+ days" },
  { key: "60", label: "Inactive 60+ days" },
  { key: "90", label: "Inactive 90+ days" },
  { key: "180", label: "Inactive 180+ days" },
  { key: "suspended", label: "Suspended" },
];

export default async function AdminAccountsPage({ searchParams }: { searchParams: Promise<{ q?: string; filter?: string }> }) {
  const { q = "", filter = "all" } = await searchParams;
  const inactiveDays = /^\d+$/.test(filter) ? Number(filter) : undefined;
  const [rows, all] = await Promise.all([getAdminAccounts({ q, inactiveDays, suspendedOnly: filter === "suspended" }), getAdminAccounts({})]);
  const href = (f: string) => `/admin/accounts?${new URLSearchParams({ ...(q ? { q } : {}), filter: f })}`;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Businesses" value={all.length} />
        <StatCard label="Inactive 90+ days" value={all.filter((r) => (r.daysInactive ?? 0) >= 90).length} tone="amber" />
        <StatCard label="Suspended" value={all.filter((r) => r.members > 0 && r.suspendedMembers === r.members).length} tone="red" />
        <StatCard label="Paying" value={all.filter((r) => r.paying).length} tone="green" hint="Can't be deleted until they cancel" />
      </div>

      <Panel
        title="Businesses"
        action={
          <form className="flex gap-2" action="/admin/accounts">
            <input type="hidden" name="filter" value={filter} />
            <label htmlFor="acct-search" className="sr-only">
              Search businesses
            </label>
            <input
              id="acct-search"
              name="q"
              defaultValue={q}
              placeholder="Business or owner email…"
              className="h-8 w-[220px] rounded-[8px] border border-border bg-surface px-2.5 text-[13px] outline-none focus:border-accent"
            />
            <button className="h-8 rounded-[8px] bg-accent px-3 text-[12.5px] font-semibold text-white">Search</button>
          </form>
        }
      >
        <div className="flex flex-wrap gap-1.5 border-b border-border-2 px-5 py-3">
          {FILTERS.map((f) => (
            <Link
              key={f.key}
              href={href(f.key)}
              aria-current={filter === f.key ? "true" : undefined}
              className={`rounded-full border px-3 py-1 text-[12px] font-semibold ${filter === f.key ? "border-accent bg-accent-weak text-accent-text" : "border-border text-text-2"}`}
            >
              {f.label}
            </Link>
          ))}
        </div>
        <div className="px-5 py-2.5 text-[12px] text-muted">
          &quot;Last activity&quot; is the most recent sign-in activity of any member or the latest sale. Suspending logs every member out and blocks sign-in on the website and the app. Deleting removes everything and can&apos;t be undone.
        </div>
        <AccountsClient rows={rows} />
      </Panel>
    </div>
  );
}
