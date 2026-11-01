import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { renewDueAccounts } from "@/lib/api-platform/billing";
import { reconcilePendingBills } from "@/lib/api-platform/services/bills";
import { sendWinbackEmails } from "@/lib/marketing-email";

export const maxDuration = 300;

// Daily (vercel.json): renew API plans with the saved card, then prune
// request logs and expired OTPs. Separate from billing-sweep so a failure
// here can never block app subscription billing.
export async function GET(req: NextRequest) {
  const authBuf = Buffer.from(req.headers.get("authorization") ?? "");
  const expectedBuf = Buffer.from(`Bearer ${process.env.CRON_SECRET ?? ""}`);
  if (!process.env.CRON_SECRET || authBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(authBuf, expectedBuf)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const renewals = await renewDueAccounts(admin);

  const ninetyDaysAgo = new Date(Date.now() - 90 * 86_400_000).toISOString();
  const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
  const [requests, otps, quotes] = await Promise.all([
    admin.from("api_key_requests").delete({ count: "exact" }).lt("created_at", ninetyDaysAgo).not("org_id", "is", null),
    admin.from("notification_otps").delete({ count: "exact" }).lt("expires_at", dayAgo),
    admin.from("shipments").delete({ count: "exact" }).eq("status", "quoted").lt("created_at", new Date(Date.now() - 3 * 86_400_000).toISOString()),
  ]);

  // Recycle bin: businesses past their 30 days are deleted for good.
  const { data: expired } = await admin
    .from("organizations")
    .select("id, name, deleted_member_ids")
    .not("deleted_at", "is", null)
    .lt("purge_at", new Date().toISOString())
    .limit(50);
  let purged = 0;
  for (const org of expired ?? []) {
    const { error } = await admin.from("organizations").delete().eq("id", org.id);
    if (error) {
      console.error("[Inventra] recycle bin purge failed:", org.id, error);
      continue;
    }
    for (const id of org.deleted_member_ids ?? []) await admin.auth.admin.deleteUser(id).catch(() => null);
    await admin.from("admin_actions").insert({ admin_email: "system", action: "business.purged", target_type: "business", target_id: org.id, target_label: org.name });
    purged++;
  }

  const bills = await reconcilePendingBills(admin).catch((err) => {
    console.error("[Inventra] bill reconciliation failed:", err);
    return null;
  });

  const winback = await sendWinbackEmails(admin).catch((err) => {
    console.error("[Inventra] win-back emails failed:", err);
    return 0;
  });

  return NextResponse.json({
    ok: true,
    purged,
    bills,
    winback,
    ranAt: new Date().toISOString(),
    renewals,
    pruned: { requestLogs: requests.count ?? 0, otps: otps.count ?? 0, expiredQuotes: quotes.count ?? 0 },
  });
}
