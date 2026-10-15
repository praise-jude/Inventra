import Link from "next/link";
import { getPlatformUsers, getUserLocationSummary } from "@/lib/queries/platform-analytics";
import { BarList } from "@/components/admin/BarList";
import { Panel, StatCard, shortDate } from "@/components/developers/shared";

const PAGE_SIZE = 50;

export default async function AdminUsersPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const { q = "", page: rawPage } = await searchParams;
  const page = Math.max(0, Number(rawPage) || 0);
  const [{ rows, total }, locations] = await Promise.all([getPlatformUsers(q, page, PAGE_SIZE), getUserLocationSummary()]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const href = (p: number) => `/admin/users?${new URLSearchParams({ ...(q ? { q } : {}), page: String(p) })}`;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Users" value={total.toLocaleString()} hint={q ? "Matching your search" : "All registered users"} />
        <StatCard label="Businesses" value={locations.businesses.toLocaleString()} />
        <StatCard label="Countries" value={locations.countries.filter((c) => c.key).length} />
        <StatCard label="Top state" value={locations.states[0]?.key.split(",")[0] ?? "—"} hint={locations.states[0] ? `${locations.states[0].count} businesses` : undefined} />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Panel title="Businesses by country">
          <BarList items={locations.countries.map((c) => ({ label: c.name, value: c.count }))} />
        </Panel>
        <Panel title="Businesses by state / region">
          <BarList items={locations.states.map((s) => ({ label: s.key, value: s.count }))} />
        </Panel>
      </div>

      <Panel
        title="All users"
        action={
          <form className="flex gap-2" action="/admin/users">
            <label htmlFor="user-search" className="sr-only">
              Search users
            </label>
            <input
              id="user-search"
              name="q"
              defaultValue={q}
              placeholder="Name or email…"
              className="h-8 w-[220px] rounded-[8px] border border-border bg-surface px-2.5 text-[13px] outline-none focus:border-accent"
            />
            <button className="h-8 rounded-[8px] bg-accent px-3 text-[12.5px] font-semibold text-white">Search</button>
          </form>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-[12.5px]">
            <thead>
              <tr className="text-left text-[11px] font-bold uppercase tracking-[0.03em] text-muted">
                <th className="px-5 py-2.5">User</th>
                <th className="px-3 py-2.5">Business</th>
                <th className="px-3 py-2.5">Business location</th>
                <th className="px-3 py-2.5">Last seen from</th>
                <th className="px-3 py-2.5">Role</th>
                <th className="px-3 py-2.5">Last active</th>
                <th className="px-5 py-2.5">Joined</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id} className="border-t border-border-2 align-top">
                  <td className="px-5 py-2.5">
                    <div className="font-semibold">{u.name}</div>
                    <div className="text-text-2">{u.email}</div>
                  </td>
                  <td className="px-3 py-2.5">{u.orgName}</td>
                  <td className="px-3 py-2.5 text-text-2">{u.businessLocation}</td>
                  <td className="px-3 py-2.5 text-text-2">
                    {u.lastSeenLocation ? (
                      <>
                        {u.lastSeenLocation}
                        <span className="ml-1.5 rounded-[5px] bg-hover px-1 py-px text-[10.5px] font-semibold uppercase">{u.lastSeenVia}</span>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-3 py-2.5 capitalize">{u.role}</td>
                  <td className="px-3 py-2.5 text-text-2">{shortDate(u.lastActiveAt)}</td>
                  <td className="px-5 py-2.5 text-text-2">{shortDate(u.createdAt)}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-5 py-8 text-center text-muted">
                    No users found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <div className="flex items-center justify-between border-t border-border-2 px-5 py-3 text-[12.5px]">
            <span className="text-text-2">
              Page {page + 1} of {pages}
            </span>
            <div className="flex gap-2">
              {page > 0 && (
                <Link href={href(page - 1)} className="font-semibold text-accent-text">
                  ← Previous
                </Link>
              )}
              {page + 1 < pages && (
                <Link href={href(page + 1)} className="font-semibold text-accent-text">
                  Next →
                </Link>
              )}
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}
