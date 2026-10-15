import Link from "next/link";
import { requireAdminProfile } from "@/lib/queries/session";
import { getRecentRequests } from "@/lib/queries/api-platform";
import { SERVICES } from "@/lib/api-platform/catalog";
import { EnvBadge, Panel } from "@/components/developers/shared";

export default async function DeveloperLogsPage({ searchParams }: { searchParams: Promise<{ env?: string; status?: string; service?: string }> }) {
  const { org } = await requireAdminProfile();
  const filters = await searchParams;
  const rows = await getRecentRequests(org.id, { environment: filters.env, status: filters.status, service: filters.service });

  const link = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams(Object.entries({ ...filters, ...patch }).filter((e): e is [string, string] => !!e[1]));
    return `/developers/logs${p.size ? `?${p}` : ""}`;
  };
  const pill = (active: boolean) => `rounded-full border px-3 py-1 text-[12px] font-semibold ${active ? "border-accent bg-accent-weak text-accent-text" : "border-border text-text-2"}`;

  return (
    <Panel
      title="Last 200 requests"
      action={
        <div className="flex flex-wrap gap-1.5">
          <Link href={link({ env: undefined })} className={pill(!filters.env)}>All</Link>
          <Link href={link({ env: "live" })} className={pill(filters.env === "live")}>Live</Link>
          <Link href={link({ env: "test" })} className={pill(filters.env === "test")}>Sandbox</Link>
          <Link href={link({ status: filters.status === "errors" ? undefined : "errors" })} className={pill(filters.status === "errors")}>Errors only</Link>
        </div>
      }
    >
      <div className="flex flex-wrap gap-1.5 border-b border-border-2 px-5 py-3">
        <Link href={link({ service: undefined })} className={pill(!filters.service)}>All APIs</Link>
        {SERVICES.map((s) => (
          <Link key={s.key} href={link({ service: s.key })} className={pill(filters.service === s.key)}>
            {s.name}
          </Link>
        ))}
      </div>
      {rows.length === 0 ? (
        <div className="px-5 py-10 text-center text-[13px] text-muted">No requests match.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-[12.5px]">
            <thead>
              <tr className="text-left text-[11px] font-bold uppercase tracking-[0.03em] text-muted">
                <th className="px-5 py-2.5">Time</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5">Request</th>
                <th className="px-3 py-2.5">Key</th>
                <th className="px-5 py-2.5 text-right">Latency</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const code = r.statusCode ?? 0;
                const tone = code >= 500 ? "text-red" : code >= 400 ? "text-amber" : code ? "text-green" : "text-muted";
                return (
                  <tr key={r.id} className="border-t border-border-2">
                    <td className="whitespace-nowrap px-5 py-2 text-text-2">{new Date(r.createdAt).toLocaleString()}</td>
                    <td className={`px-3 py-2 font-mono font-semibold ${tone}`}>{r.statusCode ?? "…"}</td>
                    <td className="px-3 py-2">
                      <span className="mr-2 font-mono text-[11.5px] font-bold text-text-2">{r.method}</span>
                      <span className="font-mono">{r.path}</span>
                    </td>
                    <td className="px-3 py-2">
                      <span className="mr-1.5">{r.keyName ?? "—"}</span>
                      <EnvBadge env={r.environment} />
                    </td>
                    <td className="px-5 py-2 text-right font-mono text-text-2">{r.latencyMs !== null ? `${r.latencyMs} ms` : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
