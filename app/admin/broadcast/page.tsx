import { createAdminClient } from "@/lib/supabase/admin";
import { audienceEmails, type Audience } from "@/lib/marketing-email";
import { BroadcastClient } from "@/components/admin/BroadcastClient";
import { Panel } from "@/components/developers/shared";

export const dynamic = "force-dynamic";

export default async function BroadcastPage() {
  const audiences: Audience[] = ["all", "active", "inactive", "free", "paying"];
  const lists = await Promise.all(audiences.map(audienceEmails));
  const counts = Object.fromEntries(audiences.map((a, i) => [a, lists[i].length]));
  const { data: history } = await createAdminClient()
    .from("admin_broadcasts")
    .select("id, subject, audience, recipients, failed, admin_email, created_at")
    .order("created_at", { ascending: false })
    .limit(30);

  return (
    <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
      <Panel title="Email businesses">
        <BroadcastClient counts={counts} />
      </Panel>
      <Panel title="Sent">
        {(history ?? []).length === 0 ? (
          <div className="px-5 py-8 text-center text-[13px] text-muted">Nothing sent yet.</div>
        ) : (
          <ul className="divide-y divide-border-2 text-[12.5px]">
            {history!.map((b) => (
              <li key={b.id} className="px-5 py-2.5">
                <div className="font-semibold">{b.subject}</div>
                <div className="text-text-2">
                  {new Date(b.created_at).toLocaleString()} · {b.recipients} sent{b.failed ? `, ${b.failed} failed` : ""}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
