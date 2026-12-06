import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { dispatchPendingAlerts, sendDailyReports } from "@/lib/owner-reports";

export const maxDuration = 300;

// 19:30 UTC = 8:30pm in Nigeria: the owner's end-of-day report. Also sends
// any instant alert whose database ping didn't get through.
export async function GET(req: NextRequest) {
  const authBuf = Buffer.from(req.headers.get("authorization") ?? "");
  const expectedBuf = Buffer.from(`Bearer ${process.env.CRON_SECRET ?? ""}`);
  if (!process.env.CRON_SECRET || authBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(authBuf, expectedBuf)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const admin = createAdminClient();
  const alerts = await dispatchPendingAlerts(admin, 500);
  const reports = await sendDailyReports(admin);
  return NextResponse.json({ ok: true, alerts, ...reports });
}
