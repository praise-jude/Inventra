import { getAdminActions } from "@/lib/queries/platform-analytics";
import { Panel } from "@/components/developers/shared";

export const dynamic = "force-dynamic";

const LABELS: Record<string, string> = {
  "feature.enabled": "Switched ON",
  "feature.disabled": "Switched OFF",
  "user.suspended": "Suspended user",
  "user.unsuspended": "Restored user",
  "user.deleted": "Deleted user",
  "business.suspended": "Suspended business",
  "business.unsuspended": "Restored business",
  "business.deleted": "Moved business to recycle bin",
  "business.restored": "Restored business",
  "business.purged": "Permanently deleted business",
  "broadcast.sent": "Sent broadcast email",
};

export default async function AdminActivityPage() {
  const rows = await getAdminActions();
  return (
    <Panel title="Admin activity (latest 200)">
      {rows.length === 0 ? (
        <div className="px-5 py-10 text-center text-[13px] text-muted">No admin actions yet.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-[12.5px]">
            <thead>
              <tr className="text-left text-[11px] font-bold uppercase tracking-[0.03em] text-muted">
                <th className="px-5 py-2.5">When</th>
                <th className="px-3 py-2.5">Admin</th>
                <th className="px-3 py-2.5">Action</th>
                <th className="px-3 py-2.5">Target</th>
                <th className="px-5 py-2.5">Details</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const reason = typeof r.details.reason === "string" ? r.details.reason : null;
                return (
                  <tr key={r.id} className="border-t border-border-2 align-top">
                    <td className="whitespace-nowrap px-5 py-2.5 text-text-2">{new Date(r.createdAt).toLocaleString()}</td>
                    <td className="px-3 py-2.5">{r.adminEmail}</td>
                    <td className={`px-3 py-2.5 font-semibold ${r.action.endsWith("deleted") || r.action.endsWith("purged") || r.action.endsWith("disabled") || r.action.endsWith(".suspended") ? "text-red" : "text-green"}`}>
                      {LABELS[r.action] ?? r.action}
                    </td>
                    <td className="px-3 py-2.5">{r.targetLabel ?? "—"}</td>
                    <td className="px-5 py-2.5 text-text-2">{reason ? `Reason: ${reason}` : ""}</td>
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
