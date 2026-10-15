import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

// Disabled flag keys, cached briefly per server instance so the gateway
// and pages don't hit the database on every request. Admin changes take
// effect within CACHE_MS everywhere (immediately on the instance that
// made the change, which calls invalidateFeatureFlags()).
const CACHE_MS = 30_000;
let cache: { at: number; disabled: Set<string> } | null = null;

export async function getDisabledFlags(): Promise<Set<string>> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.disabled;
  try {
    const { data, error } = await createAdminClient().from("platform_feature_flags").select("key").eq("enabled", false);
    if (error) throw error;
    cache = { at: Date.now(), disabled: new Set((data ?? []).map((r) => r.key)) };
  } catch (err) {
    // Fail open: a flags outage must never take the whole product down.
    console.error("[Inventra] feature flags read failed:", err);
    cache = { at: Date.now(), disabled: cache?.disabled ?? new Set() };
  }
  return cache.disabled;
}

export async function isFeatureEnabled(key: string): Promise<boolean> {
  return !(await getDisabledFlags()).has(key);
}

export function invalidateFeatureFlags() {
  cache = null;
}
