import "server-only";
import crypto from "node:crypto";
import { ApiError, upstreamError, validationError } from "@/lib/api-platform/types";
import type { ApiEnvironment } from "@/lib/api-platform/plans";

// Smile ID Enhanced KYC — ID checks across Africa. A check is accepted right
// away and the result arrives later at /api/webhooks/smile-id.

interface SmileCreds {
  baseUrl: string;
  partnerId: string;
  apiKey: string;
}

export function smileCreds(env: ApiEnvironment): SmileCreds | null {
  const partnerId = process.env.SMILE_ID_PARTNER_ID;
  const apiKey = env === "live" ? process.env.SMILE_ID_API_KEY : process.env.SMILE_ID_SANDBOX_API_KEY;
  if (!partnerId || !apiKey) return null;
  return { baseUrl: env === "live" ? "https://api.smileidentity.com" : "https://testapi.smileidentity.com", partnerId, apiKey };
}

async function token(creds: SmileCreds) {
  const res = await fetch(`${creds.baseUrl}/v3/token`, {
    method: "POST",
    headers: { "smileid-partner-id": creds.partnerId, "smileid-api-key": creds.apiKey },
    signal: AbortSignal.timeout(15_000),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.token) throw upstreamError("Identity provider could not be reached. You have not been charged.", { provider: "smile_id", status: res.status });
  return body.token as string;
}

export async function startEnhancedKyc(
  creds: SmileCreds,
  input: { country: string; idType: string; idNumber: string; firstName: string; lastName: string; email?: string; phone?: string; callbackUrl: string; privacyUrl: string },
) {
  const form = new FormData();
  form.set("country", input.country);
  form.set("id_type", input.idType);
  form.set("id_number", input.idNumber);
  form.set("callback_url", input.callbackUrl);
  form.set("user_details", JSON.stringify({ given_names: input.firstName, last_name: input.lastName, ...(input.email ? { email: input.email } : { phone_number: input.phone }) }));
  form.set("consent", JSON.stringify({ granted: true, granted_at: new Date().toISOString(), notice_language: "en", notice_privacy_policy_url: input.privacyUrl }));
  const res = await fetch(`${creds.baseUrl}/v3/enhanced_kyc`, {
    method: "POST",
    headers: { "SmileID-Partner-ID": creds.partnerId, "SmileID-Token": await token(creds) },
    body: form,
    signal: AbortSignal.timeout(30_000),
  });
  const body = await res.json().catch(() => null);
  if (res.status === 400) throw validationError(body?.message ?? "This ID check could not be started. Check the country, ID type and number.");
  if (res.status === 402) {
    console.error("[Inventra] Smile ID wallet is out of funds — top up the Smile ID account.");
    throw new ApiError(503, "provider_unavailable", "This check is temporarily unavailable. You have not been charged.");
  }
  if (!res.ok || !body?.job_id) throw upstreamError(body?.message ?? `Identity provider error (${res.status}). You have not been charged.`, { provider: "smile_id", status: res.status });
  return { jobId: body.job_id as string };
}

// Base64 HMAC-SHA256 of timestamp + partner ID + "sid_request", keyed with
// the API key that started the job.
export function smileSignature(apiKey: string, partnerId: string, timestamp: string): string {
  return crypto.createHmac("sha256", apiKey).update(`${timestamp}${partnerId}sid_request`).digest("base64");
}

export function verifySmileSignature(signature: string | null, timestamp: string | null): boolean {
  const partnerId = process.env.SMILE_ID_PARTNER_ID;
  if (!signature || !timestamp || !partnerId) return false;
  const given = Buffer.from(signature);
  return [process.env.SMILE_ID_API_KEY, process.env.SMILE_ID_SANDBOX_API_KEY].some((key) => {
    if (!key) return false;
    const expected = Buffer.from(smileSignature(key, partnerId, timestamp));
    return expected.length === given.length && crypto.timingSafeEqual(expected, given);
  });
}

export type KycStatus = "verified" | "mismatch" | "not_found" | "error";

export function mapSmileResult(status: string | undefined, reason: string | undefined): KycStatus {
  if (status === "clear") return "verified";
  if (status === "attention") return "mismatch";
  if (status === "block") return reason === "identifier_not_found" ? "not_found" : "mismatch";
  return "error";
}
