import { getRecycledOrganizations } from "@/lib/queries/platform-analytics";
import { RestoreButton } from "@/components/admin/RecycleBinClient";
import { Panel, shortDate } from "@/components/developers/shared";

export const dynamic = "force-dynamic";

export default async function RecycleBinPage() {
  const rows = await getRecycledOrganizations();
  return (
    <Panel title={`Recycle bin · ${rows.length}`}>
      <div className="px-5 py-2.5 text-[12px] text-muted">Businesses stay here for 30 days and are then permanently deleted. Restoring brings back all their data and lets their members sign in again.</div>
      {rows.length === 0 ? (
        <div className="px-5 py-10 text-center text-[13px] text-muted">The recycle bin is empty.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-[12.5px]">
            <thead>
              <tr className="text-left text-[11px] font-bold uppercase tracking-[0.03em] text-muted">
                <th className="px-5 py-2.5">Business</th>
                <th className="px-3 py-2.5 text-right">Members</th>
                <th className="px-3 py-2.5">Removed</th>
                <th className="px-3 py-2.5">Removed by</th>
                <th className="px-3 py-2.5">Deleted forever on</th>
                <th className="px-5 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.orgId} className="border-t border-border-2">
                  <td className="px-5 py-2.5 font-semibold">{r.name}</td>
                  <td className="px-3 py-2.5 text-right font-mono">{r.members}</td>
                  <td className="px-3 py-2.5 text-text-2">{shortDate(r.deletedAt)}</td>
                  <td className="px-3 py-2.5 text-text-2">{r.deletedBy ?? "—"}</td>
                  <td className="px-3 py-2.5 text-red">{shortDate(r.purgeAt)}</td>
                  <td className="px-5 py-2.5 text-right">
                    <RestoreButton orgId={r.orgId} name={r.name} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
