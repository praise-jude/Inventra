import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { SANDBOX_LIMITS, apiPlanByKey } from "@/lib/api-platform/plans";
import { effectivePlan } from "@/lib/api-platform/gateway";

export interface AccountSummary {
  plan: {
    key: string;
    name: string;
    purchasedKey: string;
    status: string;
    monthlyCalls: number;
    ratePerMinute: number;
    storageBytes: number;
    currentPeriodEnd: string | null;
    autoRenew: boolean;
    cardLast4: string | null;
    cardBrand: string | null;
    lapsed: boolean;
  };
  usage: {
    live: { month: string; calls: number; limit: number; byService: { service: string; calls: number }[] };
    test: { month: string; calls: number; limit: number; byService: { service: string; calls: number }[] };
  };
  wallet: { balance: number; lowBalanceAlert: number };
  suspended: { at: string; reason: string | null } | null;
}

export async function getAccountSummary(orgId: string): Promise<AccountSummary> {
  const admin = createAdminClient();
  const month = new Date().toISOString().slice(0, 7) + "-01";
  const [{ data: account }, { data: usage }] = await Promise.all([
    admin.from("api_accounts").select("*").eq("org_id", orgId).maybeSingle(),
    admin.from("api_usage_monthly").select("environment, service, calls").eq("org_id", orgId).eq("month", month),
  ]);
  const plan = effectivePlan(account ?? null);
  const purchased = apiPlanByKey(account?.plan_key);
  const env = (e: "live" | "test") => {
    const rows = (usage ?? []).filter((u) => u.environment === e);
    return {
      month,
      calls: rows.reduce((s, r) => s + Number(r.calls), 0),
      limit: e === "test" ? SANDBOX_LIMITS.monthlyCalls : plan.monthlyCalls,
      byService: rows.map((r) => ({ service: r.service, calls: Number(r.calls) })).sort((a, b) => b.calls - a.calls),
    };
  };
  return {
    plan: {
      key: plan.key,
      name: plan.name,
      purchasedKey: purchased.key,
      status: account?.status ?? "active",
      monthlyCalls: plan.monthlyCalls,
      ratePerMinute: plan.ratePerMinute,
      storageBytes: plan.storageBytes,
      currentPeriodEnd: account?.current_period_end ?? null,
      autoRenew: account?.auto_renew ?? true,
      cardLast4: account?.card_last4 ?? null,
      cardBrand: account?.card_brand ?? null,
      lapsed: purchased.key !== "free" && plan.key === "free",
    },
    usage: { live: env("live"), test: env("test") },
    wallet: { balance: Number(account?.wallet_balance ?? 0), lowBalanceAlert: Number(account?.low_balance_alert ?? 1000) },
    suspended: account?.suspended_at ? { at: account.suspended_at, reason: account.suspended_reason } : null,
  };
}
