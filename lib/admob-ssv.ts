import "server-only";
import { verify } from "node:crypto";

// AdMob rewarded-ad server-side verification (SSV). Google calls our
// callback URL with the reward details in the query string, signed with an
// ECDSA key from KEYS_URL. The signed message is everything before
// "&signature=" (signature and key_id are always the last two parameters).

const KEYS_URL = "https://www.gstatic.com/admob/reward/verifier-keys.json";
const KEY_CACHE_MS = 24 * 60 * 60 * 1000;

let cached: { at: number; keys: Map<string, string> } | null = null;

async function loadKeys(force: boolean): Promise<Map<string, string>> {
  if (!force && cached && Date.now() - cached.at < KEY_CACHE_MS) return cached.keys;
  const res = await fetch(KEYS_URL, { signal: AbortSignal.timeout(10_000), cache: "no-store" });
  if (!res.ok) throw new Error(`AdMob verifier keys: HTTP ${res.status}`);
  const body = (await res.json()) as { keys?: { keyId: number | string; pem: string }[] };
  const keys = new Map((body.keys ?? []).map((k) => [String(k.keyId), k.pem]));
  cached = { at: Date.now(), keys };
  return keys;
}

export type KeyLookup = (keyId: string) => Promise<string | undefined>;

// Unknown key ids trigger one refresh, since Google rotates keys.
export const googleKeyLookup: KeyLookup = async (keyId) =>
  (await loadKeys(false)).get(keyId) ?? (await loadKeys(true)).get(keyId);

export async function verifyAdmobQuery(rawQuery: string, lookup: KeyLookup = googleKeyLookup): Promise<URLSearchParams | null> {
  const query = rawQuery.startsWith("?") ? rawQuery.slice(1) : rawQuery;
  const cut = query.indexOf("&signature=");
  if (cut < 0) return null;
  const params = new URLSearchParams(query);
  const signature = params.get("signature");
  const keyId = params.get("key_id");
  if (!signature || !keyId) return null;

  const pem = await lookup(keyId);
  if (!pem) return null;
  try {
    const ok = verify("sha256", Buffer.from(query.slice(0, cut)), pem, Buffer.from(signature, "base64url"));
    return ok ? params : null;
  } catch {
    return null;
  }
}
