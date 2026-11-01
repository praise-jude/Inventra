import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { mapSmileResult, verifySmileSignature } from "@/lib/api-platform/providers/smile-id";

// Final result of an international ID check. Only the outcome is kept: the
// personal details in the payload are never stored (NDPA data minimisation).
// A check that ends in Smile ID's "error" gave no verdict, so it is refunded.
export async function POST(req: NextRequest) {
  const verified = verifySmileSignature(req.headers.get("response-signature"), req.headers.get("response-timestamp"));
  if (!verified) return NextResponse.json({ error: "Invalid signature" }, { status: 401 });

  const body = await req.json().catch(() => null);
  const jobId = req.headers.get("smileid-job-id") ?? body?.partner_params?.job_id;
  if (!jobId) return NextResponse.json({ ok: true });

  const admin = createAdminClient();
  const status = mapSmileResult(body?.status, body?.reason);
  const { data: check } = await admin
    .from("kyc_checks")
    .update({ status, match: { result: body?.status ?? null, reason: body?.reason ?? null } })
    .eq("provider_job_id", jobId)
    .eq("status", "pending")
    .select("id, org_id, environment, cost")
    .maybeSingle();

  if (check && status === "error" && check.environment === "live" && Number(check.cost) > 0) {
    const { error } = await admin.rpc("api_wallet_credit", {
      p_org_id: check.org_id,
      p_amount: Number(check.cost),
      p_kind: "refund",
      p_description: "International ID check failed — refunded",
      p_reference: `kyc_refund:${check.id}`,
    });
    if (error) console.error("[Inventra] ID check refund failed:", check.id, error);
  }
  return NextResponse.json({ ok: true });
}
