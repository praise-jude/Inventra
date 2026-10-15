import Link from "next/link";
import { requirePlatformAdmin } from "@/lib/queries/session";
import { getPlatformStats, searchOrgSubscriptions } from "@/lib/queries/platform-admin";
import { getApiPlatformAdminStats, getDownloadStats, getTrafficStats } from "@/lib/queries/platform-analytics";
import { createAdminClient } from "@/lib/supabase/admin";
import { AdminDashboardClient } from "@/components/admin/AdminDashboardClient";
import { StatCard, naira } from "@/components/developers/shared";

export default async function PlatformAdminPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  await requirePlatformAdmin();
  const { q } = await searchParams;

  const admin = createAdminClient();
  const [stats, rows, traffic, downloads, api, { count: userCount }] = await Promise.all([
    getPlatformStats(),
    searchOrgSubscriptions(q ?? ""),
    getTrafficStats(30),
    getDownloadStats(30),
    getApiPlatformAdminStats(),
    admin.from("profiles").select("id", { count: "exact", head: true }),
  ]);
  const apiRevenue30d = api.revenue30d.plans + api.revenue30d.topups + api.revenue30d.paymentFees;

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        <Link href="/admin/traffic">
          <StatCard label="Visitors today" value={traffic.visitorsToday.toLocaleString()} hint={`${traffic.visitors.toLocaleString()} in 30 days`} />
        </Link>
        <Link href="/admin/traffic">
          <StatCard label="Page views (30d)" value={traffic.pageViews.toLocaleString()} hint={`${traffic.sessions.toLocaleString()} sessions`} />
        </Link>
        <Link href="/admin/downloads">
          <StatCard label="App downloads" value={downloads.apkDownloadsAllTime.toLocaleString()} hint={`${downloads.apkDownloadsInRange.toLocaleString()} in 30 days`} />
        </Link>
        <Link href="/admin/downloads">
          <StatCard label="App installs" value={downloads.installsAllTime.toLocaleString()} hint={`${downloads.activeInstalls7d.toLocaleString()} active this week`} />
        </Link>
        <Link href="/admin/users">
          <StatCard label="Registered users" value={(userCount ?? 0).toLocaleString()} hint={`${stats.totalSubscribers} businesses`} />
        </Link>
        <Link href="/admin/api">
          <StatCard label="API revenue (30d)" value={naira(apiRevenue30d)} hint={`${api.payingAccounts} paying API accounts`} />
        </Link>
      </div>
      <AdminDashboardClient stats={stats} rows={rows} query={q ?? ""} />
    </div>
  );
}
