import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { hashApiKey } from "@/lib/api-auth";
import { getAccountSummary } from "@/lib/api-platform/account";

// GET /api/v1/account — plan, this month's usage, wallet balance. Works
// with any valid key (no scope needed) and doesn't count towards quota, so
// integrations can check headroom before a batch job.
export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization");
  const raw = auth?.startsWith("Bearer ") ? auth.slice(7).trim() : req.headers.get("x-api-key");
  if (!raw) return NextResponse.json({ error: { code: "missing_api_key", message: "Send your API key as 'Authorization: Bearer <key>'." } }, { status: 401 });
  const admin = createAdminClient();
  const { data: key } = await admin.from("api_keys").select("id, org_id, name, scopes, environment, revoked_at").eq("key_hash", hashApiKey(raw)).maybeSingle();
  if (!key || key.revoked_at) return NextResponse.json({ error: { code: "invalid_api_key", message: "Invalid or revoked API key." } }, { status: 401 });
  const summary = await getAccountSummary(key.org_id);
  return NextResponse.json({
    data: {
      key: { name: key.name, environment: key.environment, scopes: key.scopes },
      plan: summary.plan,
      usage: key.environment === "test" ? summary.usage.test : summary.usage.live,
      wallet: summary.wallet,
    },
  });
}
