import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { countryName as lookupCountryName } from "@/lib/geo/countries";

// Cross-org analytics for the platform admin center. Service-role reads
// (requirePlatformAdmin() gates every caller). Aggregation happens here
// rather than in SQL to keep the migration additive-only; each scan is
// capped so a traffic spike can't make /admin time out.

type Admin = ReturnType<typeof createAdminClient>;
const MAX_ROWS = 100_000;

async function scan<T>(admin: Admin, build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<{ rows: T[]; capped: boolean }> {
  const rows: T[] = [];
  for (let page = 0; page * 1000 < MAX_ROWS; page++) {
    const { data, error } = await build(page * 1000, page * 1000 + 999);
    if (error) {
      console.error("[Inventra] platform analytics scan failed:", error);
      break;
    }
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) return { rows, capped: false };
  }
  return { rows, capped: rows.length >= MAX_ROWS };
}

export function countryName(code: string | null): string {
  return code ? lookupCountryName(code) : "Unknown";
}

function top<K extends string>(counts: Map<K, number>, limit = 10) {
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([key, count]) => ({ key, count }));
}

function bump<K>(m: Map<K, number>, k: K, by = 1) {
  m.set(k, (m.get(k) ?? 0) + by);
}

function dayKeys(days: number) {
  const out: string[] = [];
  const start = Date.now() - (days - 1) * 86_400_000;
  for (let i = 0; i < days; i++) out.push(new Date(start + i * 86_400_000).toISOString().slice(0, 10));
  return out;
}

export interface TrafficStats {
  days: number;
  pageViews: number;
  visitors: number;
  sessions: number;
  signedInVisitors: number;
  visitorsToday: number;
  daily: { date: string; views: number; visitors: number }[];
  topPages: { key: string; count: number }[];
  referrers: { key: string; count: number }[];
  campaigns: { key: string; count: number }[];
  countries: { key: string; name: string; count: number }[];
  cities: { key: string; count: number }[];
  devices: { key: string; count: number }[];
  browsers: { key: string; count: number }[];
  capped: boolean;
}

export async function getTrafficStats(days: number): Promise<TrafficStats> {
  const admin = createAdminClient();
  const since = new Date(Date.now() - (days - 1) * 86_400_000);
  since.setUTCHours(0, 0, 0, 0);
  const { rows, capped } = await scan<{ visitor_id: string; session_id: string | null; user_id: string | null; path: string; referrer: string | null; utm_source: string | null; utm_campaign: string | null; country: string | null; region: string | null; city: string | null; device: string | null; browser: string | null; created_at: string }>(admin, (a, b) =>
    admin
      .from("site_visits")
      .select("visitor_id, session_id, user_id, path, referrer, utm_source, utm_campaign, country, region, city, device, browser, created_at")
      .gte("created_at", since.toISOString())
      .order("created_at", { ascending: false })
      .range(a, b),
  );

  const today = new Date().toISOString().slice(0, 10);
  const daily = new Map(dayKeys(days).map((d) => [d, { views: 0, visitors: new Set<string>() }]));
  const visitors = new Set<string>(), sessions = new Set<string>(), signedIn = new Set<string>(), todayVisitors = new Set<string>();
  const pages = new Map<string, number>(), refs = new Map<string, number>(), camps = new Map<string, number>();
  const countryVisitors = new Map<string, Set<string>>(), cityVisitors = new Map<string, Set<string>>();
  const devices = new Map<string, Set<string>>(), browsers = new Map<string, Set<string>>();
  const addSet = (m: Map<string, Set<string>>, k: string, v: string) => {
    const s = m.get(k) ?? new Set<string>();
    s.add(v);
    m.set(k, s);
  };

  for (const r of rows) {
    const day = r.created_at.slice(0, 10);
    const d = daily.get(day);
    if (d) {
      d.views++;
      d.visitors.add(r.visitor_id);
    }
    visitors.add(r.visitor_id);
    if (r.session_id) sessions.add(r.session_id);
    if (r.user_id) signedIn.add(r.user_id);
    if (day === today) todayVisitors.add(r.visitor_id);
    bump(pages, r.path);
    if (r.referrer) {
      try {
        bump(refs, new URL(r.referrer).hostname.replace(/^www\./, ""));
      } catch {
        bump(refs, r.referrer.slice(0, 60));
      }
    } else bump(refs, "Direct / none");
    if (r.utm_source || r.utm_campaign) bump(camps, [r.utm_source, r.utm_campaign].filter(Boolean).join(" / "));
    addSet(countryVisitors, r.country ?? "", r.visitor_id);
    if (r.city) addSet(cityVisitors, `${r.city}${r.region ? `, ${r.region}` : ""}${r.country ? ` (${r.country})` : ""}`, r.visitor_id);
    addSet(devices, r.device ?? "unknown", r.visitor_id);
    addSet(browsers, r.browser ?? "Other", r.visitor_id);
  }
  const sizes = (m: Map<string, Set<string>>) => new Map([...m.entries()].map(([k, s]) => [k, s.size]));

  return {
    days,
    pageViews: rows.length,
    visitors: visitors.size,
    sessions: sessions.size,
    signedInVisitors: signedIn.size,
    visitorsToday: todayVisitors.size,
    daily: [...daily.entries()].map(([date, v]) => ({ date, views: v.views, visitors: v.visitors.size })),
    topPages: top(pages, 12),
    referrers: top(refs, 10),
    campaigns: top(camps, 10),
    countries: top(sizes(countryVisitors), 20).map((c) => ({ ...c, name: countryName(c.key || null) })),
    cities: top(sizes(cityVisitors), 15),
    devices: top(sizes(devices), 5),
    browsers: top(sizes(browsers), 6),
    capped,
  };
}

export interface DownloadStats {
  days: number;
  apkDownloadsAllTime: number;
  apkDownloadsInRange: number;
  installsAllTime: number;
  installsInRange: number;
  activeInstalls7d: number;
  activeInstalls30d: number;
  daily: { date: string; downloads: number; installs: number }[];
  byPlatform: { key: string; count: number }[];
  downloadCountries: { key: string; name: string; count: number }[];
  installCountries: { key: string; name: string; count: number }[];
  versions: { key: string; count: number }[];
  devices: { key: string; count: number }[];
}

export async function getDownloadStats(days: number): Promise<DownloadStats> {
  const admin = createAdminClient();
  const since = new Date(Date.now() - (days - 1) * 86_400_000);
  since.setUTCHours(0, 0, 0, 0);
  const [{ data: counters }, downloads, installs] = await Promise.all([
    admin.from("platform_download_stats").select("platform, download_count"),
    scan<{ country: string | null; created_at: string }>(admin, (a, b) => admin.from("app_download_events").select("country, created_at").gte("created_at", since.toISOString()).range(a, b)),
    scan<{ platform: string; app_version: string | null; device_model: string | null; country: string | null; first_seen_at: string; last_seen_at: string }>(admin, (a, b) =>
      admin.from("app_installs").select("platform, app_version, device_model, country, first_seen_at, last_seen_at").range(a, b),
    ),
  ]);
  const daily = new Map(dayKeys(days).map((d) => [d, { downloads: 0, installs: 0 }]));
  const dlCountries = new Map<string, number>(), inCountries = new Map<string, number>(), platforms = new Map<string, number>(), versions = new Map<string, number>(), models = new Map<string, number>();
  for (const d of downloads.rows) {
    const day = daily.get(d.created_at.slice(0, 10));
    if (day) day.downloads++;
    bump(dlCountries, d.country ?? "");
  }
  const sinceIso = since.toISOString();
  const now = Date.now();
  let installsInRange = 0, active7 = 0, active30 = 0;
  for (const i of installs.rows) {
    if (i.first_seen_at >= sinceIso) {
      installsInRange++;
      const day = daily.get(i.first_seen_at.slice(0, 10));
      if (day) day.installs++;
    }
    const age = now - new Date(i.last_seen_at).getTime();
    if (age <= 7 * 86_400_000) active7++;
    if (age <= 30 * 86_400_000) active30++;
    bump(platforms, i.platform);
    bump(inCountries, i.country ?? "");
    if (i.app_version) bump(versions, i.app_version);
    if (i.device_model) bump(models, i.device_model);
  }
  const withNames = (m: Map<string, number>) => top(m, 15).map((c) => ({ ...c, name: countryName(c.key || null) }));
  return {
    days,
    apkDownloadsAllTime: (counters ?? []).reduce((s, c) => s + Number(c.download_count), 0),
    apkDownloadsInRange: downloads.rows.length,
    installsAllTime: installs.rows.length,
    installsInRange,
    activeInstalls7d: active7,
    activeInstalls30d: active30,
    daily: [...daily.entries()].map(([date, v]) => ({ date, ...v })),
    byPlatform: top(platforms, 5),
    downloadCountries: withNames(dlCountries),
    installCountries: withNames(inCountries),
    versions: top(versions, 8),
    devices: top(models, 8),
  };
}

export interface PlatformUserRow {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  orgName: string;
  businessLocation: string;
  lastSeenLocation: string | null;
  lastSeenVia: "web" | "app" | null;
  lastActiveAt: string | null;
  createdAt: string;
  suspendedAt: string | null;
  orgId: string;
}

export interface UserFilters {
  // "suspended", or "inactive" = no activity for inactiveDays (and the
  // account is at least that old)
  status?: string;
  inactiveDays?: number;
}

export async function getPlatformUsers(query: string, page: number, pageSize = 50, filters: UserFilters = {}): Promise<{ rows: PlatformUserRow[]; total: number }> {
  const admin = createAdminClient();
  let q = admin
    .from("profiles")
    .select("id, first_name, last_name, email, role, status, last_active_at, created_at, suspended_at, org_id, organizations!profiles_org_id_fkey(name, country, state)", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(page * pageSize, page * pageSize + pageSize - 1);
  const trimmed = query.trim().replace(/[%_,()\\]/g, " ");
  if (trimmed) q = q.or(`email.ilike.%${trimmed}%,first_name.ilike.%${trimmed}%,last_name.ilike.%${trimmed}%`);
  if (filters.status === "suspended") q = q.not("suspended_at", "is", null);
  if (filters.status === "inactive") {
    const cutoff = new Date(Date.now() - (filters.inactiveDays ?? 90) * 86_400_000).toISOString();
    q = q.lt("created_at", cutoff).or(`last_active_at.is.null,last_active_at.lt.${cutoff}`);
  }
  const { data, error, count } = await q;
  if (error) {
    console.error("[Inventra] getPlatformUsers failed:", error);
    return { rows: [], total: 0 };
  }
  const ids = (data ?? []).map((p) => p.id);
  const [{ data: visits }, { data: installs }] = ids.length
    ? await Promise.all([
        admin.from("site_visits").select("user_id, country, region, city, created_at").in("user_id", ids).order("created_at", { ascending: false }).limit(2000),
        admin.from("app_installs").select("user_id, country, region, city, last_seen_at").in("user_id", ids).order("last_seen_at", { ascending: false }).limit(2000),
      ])
    : [{ data: [] }, { data: [] }];
  const latest = new Map<string, { loc: string; at: string; via: "web" | "app" }>();
  const fmt = (r: { city: string | null; region: string | null; country: string | null }) =>
    [r.city, r.region, r.country ? countryName(r.country) : null].filter(Boolean).join(", ");
  for (const v of visits ?? []) {
    if (!v.user_id || latest.has(v.user_id) || !v.country) continue;
    latest.set(v.user_id, { loc: fmt(v), at: v.created_at, via: "web" });
  }
  for (const i of installs ?? []) {
    if (!i.user_id || !i.country) continue;
    const prev = latest.get(i.user_id);
    if (!prev || i.last_seen_at > prev.at) latest.set(i.user_id, { loc: fmt(i), at: i.last_seen_at, via: "app" });
  }
  return {
    total: count ?? 0,
    rows: (data ?? []).map((p: Record<string, any>) => {
      const org = Array.isArray(p.organizations) ? p.organizations[0] : p.organizations;
      const seen = latest.get(p.id);
      return {
        id: p.id,
        name: `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() || "—",
        email: p.email,
        role: p.role,
        status: p.status,
        orgName: org?.name ?? "—",
        businessLocation: [org?.state, org?.country ? countryName(org.country) : null].filter(Boolean).join(", ") || "—",
        lastSeenLocation: seen?.loc ?? null,
        lastSeenVia: seen?.via ?? null,
        lastActiveAt: p.last_active_at,
        createdAt: p.created_at,
        suspendedAt: p.suspended_at,
        orgId: p.org_id,
      };
    }),
  };
}

export async function getUserLocationSummary() {
  const admin = createAdminClient();
  const { data } = await admin.from("organizations").select("country, state");
  const byCountry = new Map<string, number>(), byState = new Map<string, number>();
  for (const o of data ?? []) {
    bump(byCountry, o.country ?? "");
    if (o.state) bump(byState, `${o.state}${o.country ? `, ${o.country}` : ""}`);
  }
  return {
    businesses: data?.length ?? 0,
    countries: top(byCountry, 15).map((c) => ({ ...c, name: countryName(c.key || null) })),
    states: top(byState, 15),
  };
}

export interface ApiPlatformAdminStats {
  revenue: { plans: number; topups: number; usageCharged: number; paymentFees: number; walletLiability: number };
  revenue30d: { plans: number; topups: number; paymentFees: number };
  callsToday: number;
  calls30d: number;
  payingAccounts: number;
  accounts: {
    orgId: string;
    orgName: string;
    ownerEmail: string | null;
    planKey: string;
    status: string;
    periodEnd: string | null;
    walletBalance: number;
    callsThisMonth: number;
    suspendedAt: string | null;
  }[];
  byService: { key: string; count: number }[];
}

export async function getApiPlatformAdminStats(): Promise<ApiPlatformAdminStats> {
  const admin = createAdminClient();
  const month = new Date().toISOString().slice(0, 7) + "-01";
  const d30 = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const todayStart = new Date();
  todayStart.setUTCHours(0, 0, 0, 0);
  const [payments, usageTxns, merchantTxns, { data: accounts }, { data: usage }, { count: callsToday }, { count: calls30d }, { data: keyOrgs }] = await Promise.all([
    scan<{ kind: string; amount: number; paid_at: string | null }>(admin, (a, b) => admin.from("api_payments").select("kind, amount, paid_at").eq("status", "success").range(a, b)),
    scan<{ amount: number }>(admin, (a, b) => admin.from("api_wallet_transactions").select("amount").eq("kind", "usage").range(a, b)),
    scan<{ platform_fee: number; paid_at: string | null }>(admin, (a, b) => admin.from("api_payment_transactions").select("platform_fee, paid_at").eq("status", "success").eq("environment", "live").range(a, b)),
    admin.from("api_accounts").select("org_id, plan_key, status, current_period_end, wallet_balance, suspended_at"),
    admin.from("api_usage_monthly").select("org_id, service, calls").eq("month", month).eq("environment", "live"),
    admin.from("api_key_requests").select("id", { count: "exact", head: true }).not("org_id", "is", null).gte("created_at", todayStart.toISOString()),
    admin.from("api_key_requests").select("id", { count: "exact", head: true }).not("org_id", "is", null).gte("created_at", d30),
    admin.from("api_keys").select("org_id").is("revoked_at", null),
  ]);

  const sum = <T,>(rows: T[], f: (r: T) => number) => rows.reduce((s, r) => s + f(r), 0);
  const recent = (iso: string | null) => !!iso && iso >= d30;
  const callsByOrg = new Map<string, number>(), byService = new Map<string, number>();
  for (const u of usage ?? []) {
    bump(callsByOrg, u.org_id, Number(u.calls));
    bump(byService, u.service, Number(u.calls));
  }
  const orgIds = [...new Set([...(accounts ?? []).map((a) => a.org_id), ...(keyOrgs ?? []).map((k) => k.org_id), ...callsByOrg.keys()])];
  const [{ data: orgs }, { data: owners }] = orgIds.length
    ? await Promise.all([
        admin.from("organizations").select("id, name").in("id", orgIds),
        admin.from("profiles").select("org_id, email").eq("role", "owner").in("org_id", orgIds),
      ])
    : [{ data: [] }, { data: [] }];
  const orgName = new Map((orgs ?? []).map((o) => [o.id, o.name]));
  const owner = new Map((owners ?? []).map((o) => [o.org_id, o.email]));
  const acctByOrg = new Map((accounts ?? []).map((a) => [a.org_id, a]));
  const now = new Date().toISOString();

  return {
    revenue: {
      plans: sum(payments.rows.filter((p) => p.kind !== "topup"), (p) => Number(p.amount)),
      topups: sum(payments.rows.filter((p) => p.kind === "topup"), (p) => Number(p.amount)),
      usageCharged: -sum(usageTxns.rows, (t) => Number(t.amount)),
      paymentFees: sum(merchantTxns.rows, (t) => Number(t.platform_fee)),
      walletLiability: sum(accounts ?? [], (a) => Number(a.wallet_balance)),
    },
    revenue30d: {
      plans: sum(payments.rows.filter((p) => p.kind !== "topup" && recent(p.paid_at)), (p) => Number(p.amount)),
      topups: sum(payments.rows.filter((p) => p.kind === "topup" && recent(p.paid_at)), (p) => Number(p.amount)),
      paymentFees: sum(merchantTxns.rows.filter((t) => recent(t.paid_at)), (t) => Number(t.platform_fee)),
    },
    callsToday: callsToday ?? 0,
    calls30d: calls30d ?? 0,
    payingAccounts: (accounts ?? []).filter((a) => a.plan_key !== "free" && a.status === "active" && (a.current_period_end ?? "") > now).length,
    accounts: orgIds
      .map((id) => {
        const a = acctByOrg.get(id);
        return {
          orgId: id,
          orgName: orgName.get(id) ?? id,
          ownerEmail: owner.get(id) ?? null,
          planKey: a?.plan_key ?? "free",
          status: a?.status ?? "active",
          periodEnd: a?.current_period_end ?? null,
          walletBalance: Number(a?.wallet_balance ?? 0),
          callsThisMonth: callsByOrg.get(id) ?? 0,
          suspendedAt: a?.suspended_at ?? null,
        };
      })
      .sort((a, b) => b.callsThisMonth - a.callsThisMonth || b.walletBalance - a.walletBalance),
    byService: top(byService, 18),
  };
}

export interface AdminAccountRow {
  orgId: string;
  name: string;
  ownerEmail: string | null;
  country: string | null;
  createdAt: string;
  members: number;
  suspendedMembers: number;
  sales: number;
  products: number;
  lastActivityAt: string | null;
  daysInactive: number | null;
  appPlan: string;
  appStatus: string | null;
  apiPlan: string;
  paying: boolean;
}

// Every business with its last activity (latest member activity or sale,
// whichever is newer) for the Accounts page and its inactive filter.
export async function getAdminAccounts(opts: { q?: string; inactiveDays?: number; suspendedOnly?: boolean }): Promise<AdminAccountRow[]> {
  const admin = createAdminClient();
  const [{ data: orgs }, { data: activity }, { data: owners }, { data: subs }, { data: apis }] = await Promise.all([
    admin.from("organizations").select("id, name, country, created_at").is("deleted_at", null).order("created_at", { ascending: false }).limit(5000),
    admin.rpc("admin_org_activity"),
    admin.from("profiles").select("org_id, email").eq("role", "owner"),
    admin.from("subscriptions").select("org_id, plan_key, status, current_period_end"),
    admin.from("api_accounts").select("org_id, plan_key, status, current_period_end"),
  ]);
  const act = new Map(((activity ?? []) as Record<string, any>[]).map((a) => [a.org_id, a]));
  const owner = new Map((owners ?? []).map((o) => [o.org_id, o.email]));
  const sub = new Map((subs ?? []).map((s) => [s.org_id, s]));
  const api = new Map((apis ?? []).map((a) => [a.org_id, a]));
  const now = Date.now();
  const nowIso = new Date().toISOString();
  const q = opts.q?.trim().toLowerCase();

  return (orgs ?? [])
    .map((o) => {
      const a = act.get(o.id) ?? {};
      const last = [a.last_active_at, a.last_sign_in_at, a.last_sale_at].filter(Boolean).sort().pop() ?? null;
      const s = sub.get(o.id);
      const ap = api.get(o.id);
      const payingApp = !!s && s.plan_key !== "free" && ["active", "trialing", "past_due"].includes(s.status) && (!s.current_period_end || s.current_period_end > nowIso);
      const payingApi = !!ap && ap.plan_key !== "free" && ap.status === "active" && (ap.current_period_end ?? "") > nowIso;
      return {
        orgId: o.id,
        name: o.name,
        ownerEmail: owner.get(o.id) ?? null,
        country: o.country,
        createdAt: o.created_at,
        members: Number(a.members ?? 0),
        suspendedMembers: Number(a.suspended_members ?? 0),
        sales: Number(a.sales ?? 0),
        products: Number(a.products ?? 0),
        lastActivityAt: last,
        daysInactive: Math.floor((now - new Date(last ?? o.created_at).getTime()) / 86_400_000),
        appPlan: s?.plan_key ?? "free",
        appStatus: s?.status ?? null,
        apiPlan: ap?.plan_key ?? "free",
        paying: payingApp || payingApi,
      };
    })
    .filter((r) => !q || r.name.toLowerCase().includes(q) || (r.ownerEmail ?? "").toLowerCase().includes(q))
    .filter((r) => !opts.inactiveDays || (r.daysInactive ?? 0) >= opts.inactiveDays)
    .filter((r) => !opts.suspendedOnly || (r.members > 0 && r.suspendedMembers === r.members))
    .sort((a, b) => (b.daysInactive ?? 0) - (a.daysInactive ?? 0));
}

export interface AdminActionRow {
  id: string;
  adminEmail: string;
  action: string;
  targetType: string | null;
  targetLabel: string | null;
  details: Record<string, unknown>;
  createdAt: string;
}

export async function getAdminActions(limit = 200): Promise<AdminActionRow[]> {
  const { data } = await createAdminClient()
    .from("admin_actions")
    .select("id, admin_email, action, target_type, target_label, details, created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data ?? []).map((a) => ({
    id: a.id,
    adminEmail: a.admin_email,
    action: a.action,
    targetType: a.target_type,
    targetLabel: a.target_label,
    details: a.details ?? {},
    createdAt: a.created_at,
  }));
}

export interface BusinessActivityRow {
  id: string;
  orgId: string;
  orgName: string;
  actorName: string | null;
  actorRole: string | null;
  action: string;
  module: string | null;
  entityLabel: string | null;
  branchName: string | null;
  device: string | null;
  createdAt: string;
}

// Every business's own audit trail (what owners and staff did inside the
// app), across all organizations, newest first.
export async function getBusinessActivity(opts: { orgId?: string; module?: string; q?: string; page: number; pageSize?: number }) {
  const admin = createAdminClient();
  const size = opts.pageSize ?? 100;
  let q = admin
    .from("audit_logs")
    .select("id, org_id, actor_name, actor_role, action, module, entity_label, branch_name, device, created_at", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(opts.page * size, opts.page * size + size - 1);
  if (opts.orgId) q = q.eq("org_id", opts.orgId);
  if (opts.module) q = q.eq("module", opts.module);
  const term = opts.q?.trim().replace(/[%_,()\\]/g, " ");
  if (term) q = q.or(`actor_name.ilike.%${term}%,action.ilike.%${term}%,entity_label.ilike.%${term}%`);
  const [{ data, count }, { data: orgs }] = await Promise.all([q, admin.from("organizations").select("id, name").order("name")]);
  const names = new Map((orgs ?? []).map((o) => [o.id, o.name]));
  return {
    total: count ?? 0,
    orgs: (orgs ?? []).map((o) => ({ id: o.id, name: o.name })),
    rows: (data ?? []).map((r) => ({
      id: r.id,
      orgId: r.org_id,
      orgName: names.get(r.org_id) ?? "Deleted business",
      actorName: r.actor_name,
      actorRole: r.actor_role,
      action: r.action,
      module: r.module,
      entityLabel: r.entity_label,
      branchName: r.branch_name,
      device: r.device,
      createdAt: r.created_at,
    })) as BusinessActivityRow[],
  };
}

export interface RecycledOrgRow {
  orgId: string;
  name: string;
  deletedAt: string;
  deletedBy: string | null;
  purgeAt: string | null;
  members: number;
}

export async function getRecycledOrganizations(): Promise<RecycledOrgRow[]> {
  const { data } = await createAdminClient()
    .from("organizations")
    .select("id, name, deleted_at, deleted_by, purge_at, deleted_member_ids")
    .not("deleted_at", "is", null)
    .order("purge_at");
  return (data ?? []).map((o) => ({
    orgId: o.id,
    name: o.name,
    deletedAt: o.deleted_at,
    deletedBy: o.deleted_by,
    purgeAt: o.purge_at,
    members: o.deleted_member_ids?.length ?? 0,
  }));
}
