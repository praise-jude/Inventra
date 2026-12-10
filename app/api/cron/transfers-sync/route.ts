import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { syncTransfersFromPaystack } from "@/lib/transfers";

export const maxDuration = 300;

// Every few minutes (the server's auto-repair calls it): ask Paystack for
// transfers into every business's account number, so a lost webhook never
// means a lost payment.
export async function GET(req: NextRequest) {
  const authBuf = Buffer.from(req.headers.get("authorization") ?? "");
  const expectedBuf = Buffer.from(`Bearer ${process.env.CRON_SECRET ?? ""}`);
  if (!process.env.CRON_SECRET || authBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(authBuf, expectedBuf)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const admin = createAdminClient();
  const { data: accounts } = await admin.from("transfer_accounts").select("org_id").eq("active", true);
  let added = 0;
  for (const a of accounts ?? []) added += await syncTransfersFromPaystack(admin, a.org_id, 60_000);
  return NextResponse.json({ ok: true, businesses: accounts?.length ?? 0, added });
}
