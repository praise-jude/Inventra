import "server-only";
import { ApiError, upstreamError } from "@/lib/api-platform/types";
import type { ApiEnvironment } from "@/lib/api-platform/plans";

// Dojah — Nigerian KYC/KYB lookups (NIMC, NIBSS, CAC). Sandbox keys go to
// sandbox.dojah.io, which returns fixed test identities without charging.
// Auth is AppId + the raw secret in Authorization (no "Bearer").

interface DojahCreds {
  baseUrl: string;
  appId: string;
  secret: string;
}

export function dojahCreds(env: ApiEnvironment): DojahCreds | null {
  if (env === "live") {
    if (!process.env.DOJAH_APP_ID || !process.env.DOJAH_SECRET_KEY) return null;
    return { baseUrl: "https://api.dojah.io", appId: process.env.DOJAH_APP_ID, secret: process.env.DOJAH_SECRET_KEY };
  }
  if (!process.env.DOJAH_SANDBOX_APP_ID || !process.env.DOJAH_SANDBOX_SECRET_KEY) return null;
  return { baseUrl: "https://sandbox.dojah.io", appId: process.env.DOJAH_SANDBOX_APP_ID, secret: process.env.DOJAH_SANDBOX_SECRET_KEY };
}

export async function dojahGet<T = Record<string, unknown>>(creds: DojahCreds, path: string, params: Record<string, string | undefined>): Promise<T | null> {
  const qs = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => !!e[1])).toString();
  const res = await fetch(`${creds.baseUrl}${path}?${qs}`, {
    headers: { AppId: creds.appId, Authorization: creds.secret },
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status === 404) return null;
  const body = await res.json().catch(() => null);
  if (res.status === 402) {
    console.error("[Inventra] Dojah wallet is out of funds — top up the Dojah account.");
    throw new ApiError(503, "provider_unavailable", "Identity verification is temporarily unavailable. You have not been charged.");
  }
  if (!res.ok) {
    if (res.status === 400 && /not found|no record|invalid/i.test(body?.error ?? "")) return null;
    throw upstreamError(body?.error ?? `Identity provider error (${res.status}).`, { provider: "dojah", status: res.status });
  }
  return (body?.entity ?? null) as T | null;
}
