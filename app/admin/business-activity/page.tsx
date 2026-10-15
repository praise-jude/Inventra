import Link from "next/link";
import { getBusinessActivity } from "@/lib/queries/platform-analytics";
import { Panel } from "@/components/developers/shared";

export const dynamic = "force-dynamic";

const MODULES = ["Sales", "Products", "Inventory", "Supply Records", "Expenses", "Customers", "Cash Register", "Reports", "Billing", "Team", "Branches", "Branch Staff", "Settings", "Auth", "Support", "Ask AI"];
const PAGE_SIZE = 100;

// "Grandfather view": everything owners and staff do inside their own
// businesses, across every business on the platform.
export default async function BusinessActivityPage({ searchParams }: { searchParams: Promise<{ org?: string; module?: string; q?: string; page?: string }> }) {
  const sp = await searchParams;
  const page = Math.max(0, Number(sp.page) || 0);
  const { rows, total, orgs } = await getBusinessActivity({ orgId: sp.org || undefined, module: sp.module || undefined, q: sp.q, page, pageSize: PAGE_SIZE });
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const href = (p: number) => `/admin/business-activity?${new URLSearchParams(Object.entries({ ...sp, page: String(p) }).filter((e): e is [string, string] => !!e[1]))}`;
  const select = "h-8 rounded-[8px] border border-border bg-surface px-2 text-[12.5px] outline-none focus:border-accent";

  return (
    <Panel title={`Business activity · ${total.toLocaleString()} events`}>
      <form action="/admin/business-activity" className="flex flex-wrap gap-2 border-b border-border-2 px-5 py-3">
        <label className="sr-only" htmlFor="ba-org">
          Business
        </label>
        <select id="ba-org" name="org" defaultValue={sp.org ?? ""} className={select}>
          <option value="">All businesses</option>
          {orgs.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
        <label className="sr-only" htmlFor="ba-module">
          Area
        </label>
        <select id="ba-module" name="module" defaultValue={sp.module ?? ""} className={select}>
          <option value="">All areas</option>
          {MODULES.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <label className="sr-only" htmlFor="ba-q">
          Search
        </label>
        <input id="ba-q" name="q" defaultValue={sp.q ?? ""} placeholder="Person, action or item…" className={`${select} w-[220px] px-2.5`} />
        <button className="h-8 rounded-[8px] bg-accent px-3 text-[12.5px] font-semibold text-white">Filter</button>
        {(sp.org || sp.module || sp.q) && (
          <Link href="/admin/business-activity" className="flex h-8 items-center px-2 text-[12.5px] font-semibold text-text-2">
            Clear
          </Link>
        )}
      </form>

      {rows.length === 0 ? (
        <div className="px-5 py-10 text-center text-[13px] text-muted">No activity matches.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] text-[12.5px]">
            <thead>
              <tr className="text-left text-[11px] font-bold uppercase tracking-[0.03em] text-muted">
                <th className="px-5 py-2.5">When</th>
                <th className="px-3 py-2.5">Business</th>
                <th className="px-3 py-2.5">Who</th>
                <th className="px-3 py-2.5">Area</th>
                <th className="px-3 py-2.5">What happened</th>
                <th className="px-5 py-2.5">Item</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-border-2 align-top">
                  <td className="whitespace-nowrap px-5 py-2 text-text-2">{new Date(r.createdAt).toLocaleString()}</td>
                  <td className="px-3 py-2">
                    <Link href={`/admin/business-activity?org=${r.orgId}`} className="font-semibold hover:underline">
                      {r.orgName}
                    </Link>
                    {r.branchName && <div className="text-[11.5px] text-text-2">{r.branchName}</div>}
                  </td>
                  <td className="px-3 py-2">
                    {r.actorName ?? "—"}
                    {r.actorRole && <span className="ml-1 text-[11.5px] capitalize text-text-2">({r.actorRole})</span>}
                  </td>
                  <td className="px-3 py-2">{r.module ?? "—"}</td>
                  <td className="px-3 py-2 font-mono text-[12px]">{r.action}</td>
                  <td className="px-5 py-2 text-text-2">{r.entityLabel ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-between border-t border-border-2 px-5 py-3 text-[12.5px]">
          <span className="text-text-2">
            Page {page + 1} of {pages}
          </span>
          <div className="flex gap-3">
            {page > 0 && (
              <Link href={href(page - 1)} className="font-semibold text-accent-text">
                ← Newer
              </Link>
            )}
            {page + 1 < pages && (
              <Link href={href(page + 1)} className="font-semibold text-accent-text">
                Older →
              </Link>
            )}
          </div>
        </div>
      )}
    </Panel>
  );
}
