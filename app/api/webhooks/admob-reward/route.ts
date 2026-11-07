import { NextRequest, NextResponse } from "next/server";
import { verifyAdmobQuery } from "@/lib/admob-ssv";
import { createAdminClient } from "@/lib/supabase/admin";

// AdMob calls this after a viewer finishes a rewarded ad in the mobile app.
// The app sets user_id to the business (org) id; the reward itself (more
// Free plan room) and the daily cap live in grant_ad_reward(). Any signed
// request gets a 200 so Google doesn't keep retrying a reward we declined.

// Numeric part of the Royal Inventra rewarded unit (ca-app-pub-…/7914513916).
const REWARDED_AD_UNIT = process.env.ADMOB_REWARDED_AD_UNIT || "7914513916";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest) {
  const params = await verifyAdmobQuery(req.nextUrl.search).catch((err) => {
    console.error("[Inventra] AdMob reward verification failed:", err);
    return null;
  });
  if (!params) return NextResponse.json({ error: "Invalid signature" }, { status: 401 });

  // AdMob's "Verify URL" test in the console sends no user or transaction.
  const orgId = params.get("user_id") ?? "";
  const transactionId = params.get("transaction_id") ?? "";
  if (!UUID.test(orgId) || !transactionId || params.get("ad_unit") !== REWARDED_AD_UNIT) {
    return NextResponse.json({ ok: true, granted: false });
  }

  const { data, error } = await createAdminClient().rpc("grant_ad_reward", {
    p_transaction_id: transactionId,
    p_org_id: orgId,
  });
  if (error) {
    console.error("[Inventra] grant_ad_reward failed:", transactionId, error);
    // 500 lets Google retry; the grant is idempotent by transaction id.
    return NextResponse.json({ error: "Could not record reward" }, { status: 500 });
  }
  return NextResponse.json({ ok: true, granted: data === true });
}
