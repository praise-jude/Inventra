import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { renewDueAccounts } from "@/lib/api-platform/billing";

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

  return NextResponse.json({
    ok: true,
    ranAt: new Date().toISOString(),
    renewals,
    pruned: { requestLogs: requests.count ?? 0, otps: otps.count ?? 0, expiredQuotes: quotes.count ?? 0 },
  });
}
