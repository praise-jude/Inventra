import "server-only";
import { ApiError, upstreamError } from "@/lib/api-platform/types";

// Prembly — face comparison and ID document reading. Auth is an x-api-key
// header. Live only: Inventra's sandbox simulates both checks.

export function premblyConfigured(): boolean {
  return !!process.env.PREMBLY_API_KEY;
}

async function post(path: string, body: Record<string, unknown>) {
  const res = await fetch(`https://api.prembly.com${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": process.env.PREMBLY_API_KEY ?? "" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(40_000),
  });
  const data = (await res.json().catch(() => null)) as Record<string, any> | null;
  if (res.status === 401 || res.status === 402 || res.status === 403) {
    console.error("[Inventra] Prembly refused the request — check the key and wallet.", res.status);
    throw new ApiError(503, "provider_unavailable", "This check is temporarily unavailable. You have not been charged.");
  }
  if (!res.ok || !data) throw upstreamError(data?.message ?? `Verification provider error (${res.status}). You have not been charged.`, { provider: "prembly", status: res.status });
  return data;
}

export async function compareFaces(imageOne: string, imageTwo: string) {
  const data = await post("/verification/biometrics/face/comparison", { image_one: imageOne, image_two: imageTwo });
  return { confidence: typeof data.confidence === "number" ? data.confidence : 0, matched: data.status === true && data.response_code === "00" };
}

export async function readDocument(input: { image: string; country: string; type: string }) {
  const data = await post("/verification/document", { doc_image: input.image, doc_country: input.country, doc_type: input.type });
  const verified = data.status === true && data.response_code === "00" && data.verification?.status === "VERIFIED";
  return { verified, document: (data.data ?? null) as Record<string, any> | null };
}
