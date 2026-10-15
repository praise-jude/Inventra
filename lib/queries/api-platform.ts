import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAccountSummary, type AccountSummary } from "@/lib/api-platform/account";

export interface DeveloperOverview {
  account: AccountSummary;
  daily: { date: string; live: number; test: number; errors: number }[];
  keyCount: { live: number; test: number };
}

export interface ApiRequestRow {
  id: string;
  method: string;
  path: string;
  service: string | null;
  environment: string | null;
  statusCode: number | null;
  latencyMs: number | null;
  keyName: string | null;
  createdAt: string;
}

export interface WalletTxnRow {
  id: string;
  amount: number;
  balanceAfter: number;
  kind: string;
  service: string | null;
  description: string | null;
  createdAt: string;
}

export async function getDeveloperOverview(orgId: string): Promise<DeveloperOverview> {
  const admin = createAdminClient();
  const since = new Date(Date.now() - 29 * 86_400_000);
  since.setUTCHours(0, 0, 0, 0);
  const [account, { data: reqs }, { data: keys }] = await Promise.all([
    getAccountSummary(orgId),
    admin
      .from("api_key_requests")
      .select("environment, status_code, created_at")
      .eq("org_id", orgId)
      .gte("created_at", since.toISOString())
      .limit(50000),
    admin.from("api_keys").select("environment").eq("org_id", orgId).is("revoked_at", null),
  ]);
  const byDay = new Map<string, { live: number; test: number; errors: number }>();
  for (let i = 0; i < 30; i++) {
    byDay.set(new Date(since.getTime() + i * 86_400_000).toISOString().slice(0, 10), { live: 0, test: 0, errors: 0 });
  }
  for (const r of reqs ?? []) {
    const d = byDay.get(String(r.created_at).slice(0, 10));
    if (!d) continue;
    if (r.environment === "test") d.test++;
    else d.live++;
    if ((r.status_code ?? 0) >= 400) d.errors++;
  }
  return {
    account,
    daily: [...byDay.entries()].map(([date, v]) => ({ date, ...v })),
    keyCount: {
      live: (keys ?? []).filter((k) => k.environment !== "test").length,
      test: (keys ?? []).filter((k) => k.environment === "test").length,
    },
  };
}

export async function getRecentRequests(orgId: string, filters: { environment?: string; status?: string; service?: string }): Promise<ApiRequestRow[]> {
  const admin = createAdminClient();
  let q = admin
    .from("api_key_requests")
    .select("id, method, path, service, environment, status_code, latency_ms, created_at, api_keys(name)")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false })
    .limit(200);
  if (filters.environment === "live" || filters.environment === "test") q = q.eq("environment", filters.environment);
  if (filters.status === "errors") q = q.gte("status_code", 400);
  if (filters.service) q = q.eq("service", filters.service);
  const { data } = await q;
  return (data ?? []).map((r: Record<string, any>) => ({
    id: r.id,
    method: r.method,
    path: r.path,
    service: r.service,
    environment: r.environment,
    statusCode: r.status_code,
    latencyMs: r.latency_ms,
    keyName: r.api_keys?.name ?? null,
    createdAt: r.created_at,
  }));
}

export async function getWalletTransactions(orgId: string, limit = 50): Promise<WalletTxnRow[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("api_wallet_transactions")
    .select("id, amount, balance_after, kind, service, description, created_at")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data ?? []).map((t) => ({
    id: t.id,
    amount: Number(t.amount),
    balanceAfter: Number(t.balance_after),
    kind: t.kind,
    service: t.service,
    description: t.description,
    createdAt: t.created_at,
  }));
}
