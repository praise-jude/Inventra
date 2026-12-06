import "server-only";
import { ApiError, upstreamError } from "@/lib/api-platform/types";
import type { ApiEnvironment } from "@/lib/api-platform/plans";

// VTpass — airtime, data, electricity, cable TV and exam PINs. Sandbox keys
// go to sandbox.vtpass.com. POST uses api-key + secret-key; GET uses
// api-key + public-key.

interface VtpassCreds {
  baseUrl: string;
  apiKey: string;
  publicKey: string;
  secretKey: string;
}

export function vtpassCreds(env: ApiEnvironment): VtpassCreds | null {
  const [baseUrl, apiKey, publicKey, secretKey] =
    env === "live"
      ? ["https://vtpass.com/api", process.env.VTPASS_API_KEY, process.env.VTPASS_PUBLIC_KEY, process.env.VTPASS_SECRET_KEY]
      : ["https://sandbox.vtpass.com/api", process.env.VTPASS_SANDBOX_API_KEY, process.env.VTPASS_SANDBOX_PUBLIC_KEY, process.env.VTPASS_SANDBOX_SECRET_KEY];
  if (!apiKey || !publicKey || !secretKey) return null;
  return { baseUrl, apiKey, publicKey, secretKey };
}

export type BillOutcome = "success" | "pending" | "failed";

// Codes that mean the purchase definitely did not go through, so the wallet
// can be refunded. VTpass's rule is that anything else, including a timeout,
// must be treated as pending and requeried: a customer may have received the
// value, so refunding on doubt would give it away for free.
const FAILED_CODES = new Set([
  "010", "011", "012", "013", "016", "017", "018", "019", "021", "022", "023", "024",
  "027", "028", "030", "031", "032", "034", "035", "040", "085", "087", "091",
]);

export function classifyVtpass(code: string | undefined, transactionStatus: string | undefined): BillOutcome {
  if (code === "000" && transactionStatus === "delivered") return "success";
  if (code && FAILED_CODES.has(code)) return "failed";
  if (code === "000" && (transactionStatus === "failed" || transactionStatus === "reversed")) return "failed";
  return "pending";
}

// First 12 characters must be the current date and time in Lagos (GMT+1).
export function vtpassRequestId(suffix: string, now = new Date()): string {
  const lagos = new Date(now.getTime() + 3_600_000).toISOString();
  return `${lagos.slice(0, 16).replace(/[-T:]/g, "")}${suffix}`;
}

export interface VtpassResult {
  outcome: BillOutcome;
  code: string | null;
  message: string | null;
  transactionId: string | null;
  token: string | null;
  units: string | null;
}

export function readVtpassResult(body: Record<string, any> | null): VtpassResult {
  const tx = body?.content?.transactions;
  const code = body?.code === undefined ? undefined : String(body.code);
  const raw = body?.token || body?.tokens?.[0] || body?.purchased_code || tx?.extras || null;
  return {
    outcome: classifyVtpass(code, tx?.status),
    code: code ?? null,
    message: body?.response_description ?? null,
    transactionId: tx?.transactionId ? String(tx.transactionId) : null,
    token: raw ? String(raw).replace(/^\s*token\s*:\s*/i, "") : null,
    units: body?.units ?? null,
  };
}

async function post(creds: VtpassCreds, path: string, body: Record<string, unknown>) {
  const res = await fetch(`${creds.baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "api-key": creds.apiKey, "secret-key": creds.secretKey },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45_000),
  });
  return (await res.json().catch(() => null)) as Record<string, any> | null;
}

// A timeout or unreadable reply on a purchase is "pending", never "failed".
export async function vtpassPay(creds: VtpassCreds, body: Record<string, unknown>): Promise<VtpassResult> {
  try {
    return readVtpassResult(await post(creds, "/pay", body));
  } catch (err) {
    console.error("[Inventra] VTpass pay had no clear answer; leaving pending:", err);
    return { outcome: "pending", code: null, message: "No clear answer yet.", transactionId: null, token: null, units: null };
  }
}

// A requery's error codes describe the requery itself (bad keys, blocked IP),
// not the purchase, so only these prove a purchase failed.
const REQUERY_FAILED_CODES = new Set(["016", "040", "091"]);

export function readRequeryResult(body: Record<string, any> | null, notFoundMeansFailed: boolean): VtpassResult {
  const result = readVtpassResult(body);
  const code = result.code ?? "";
  // 015: VTpass has no such request. A request sent moments ago may simply
  // not have landed yet, so this only counts once enough time has passed.
  if (code === "015" && notFoundMeansFailed) return { ...result, outcome: "failed" };
  if (result.outcome === "failed" && code !== "000" && !REQUERY_FAILED_CODES.has(code)) return { ...result, outcome: "pending" };
  return result;
}

export async function vtpassRequery(creds: VtpassCreds, requestId: string, notFoundMeansFailed: boolean): Promise<VtpassResult> {
  return readRequeryResult(await post(creds, "/requery", { request_id: requestId }), notFoundMeansFailed);
}

export async function vtpassVerify(creds: VtpassCreds, body: { serviceID: string; billersCode: string; type?: string }) {
  const result = await post(creds, "/merchant-verify", body);
  if (!result) throw upstreamError("Bill provider did not respond. Try again.");
  const content = result.content ?? {};
  if (result.code !== "000" || content.WrongBillersCode || content.error) return null;
  return { customerName: content.Customer_Name ?? null, address: content.Address ?? null, minimumAmount: content.Minimum_Amount ?? content.Min_Purchase_Amount ?? null, meterType: content.Meter_Type ?? null };
}

export async function vtpassVariations(creds: VtpassCreds, serviceID: string) {
  const res = await fetch(`${creds.baseUrl}/service-variations?serviceID=${encodeURIComponent(serviceID)}`, {
    headers: { "api-key": creds.apiKey, "public-key": creds.publicKey },
    signal: AbortSignal.timeout(20_000),
  });
  const body = await res.json().catch(() => null);
  const list = body?.content?.variations ?? body?.content?.varations;
  if (!res.ok || !Array.isArray(list)) throw new ApiError(502, "upstream_error", "Could not load plans. Try again.", { provider: "vtpass", status: res.status });
  return (list as { variation_code: string; name: string; variation_amount: string }[]).map((v) => ({ code: v.variation_code, name: v.name, amount: Number(v.variation_amount) }));
}
