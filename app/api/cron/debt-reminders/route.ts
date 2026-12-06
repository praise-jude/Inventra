import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { runAutoReminders } from "@/lib/debt-reminders";

export const maxDuration = 300;

// 08:00 UTC = 9am in Nigeria: a polite hour for reminders.
export async function GET(req: NextRequest) {
  const authBuf = Buffer.from(req.headers.get("authorization") ?? "");
  const expectedBuf = Buffer.from(`Bearer ${process.env.CRON_SECRET ?? ""}`);
  if (!process.env.CRON_SECRET || authBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(authBuf, expectedBuf)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json({ ok: true, ...(await runAutoReminders(createAdminClient())) });
}
