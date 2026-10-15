import { getDownloadStats } from "@/lib/queries/platform-analytics";
import { AreaChart } from "@/components/charts/AreaChart";
import { BarList } from "@/components/admin/BarList";
import { RangePicker } from "@/components/admin/AdminNav";
import { Panel, StatCard } from "@/components/developers/shared";

export default async function AdminDownloadsPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const raw = Number((await searchParams).days);
  const days = [7, 30, 90].includes(raw) ? raw : 30;
  const d = await getDownloadStats(days);
  const step = Math.max(1, Math.ceil(d.daily.length / 8));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <div className="text-[13px] text-text-2">
          <strong>Downloads</strong> = APK download clicks on the website. <strong>Installs</strong> = first opens of the mobile app (counted once per device).
        </div>
        <RangePicker days={days} basePath="/admin/downloads" />
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <StatCard label="Downloads (all time)" value={d.apkDownloadsAllTime.toLocaleString()} />
        <StatCard label={`Downloads (${days}d)`} value={d.apkDownloadsInRange.toLocaleString()} />
        <StatCard label="Installs (all time)" value={d.installsAllTime.toLocaleString()} hint={`${d.installsInRange.toLocaleString()} new in ${days} days`} />
        <StatCard label="Active this week" value={d.activeInstalls7d.toLocaleString()} hint="Opened the app in 7 days" />
        <StatCard label="Active this month" value={d.activeInstalls30d.toLocaleString()} hint="Opened the app in 30 days" />
      </div>

      <Panel title={`Downloads and new installs, last ${days} days`}>
        <div className="px-3 pb-2 pt-3">
          <AreaChart
            idPrefix="dl"
            height={220}
            months={d.daily.map((x, i) => (i % (step * 2) === 0 ? new Date(x.date).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : ""))}
            series={[
              { key: "downloads", color: "var(--accent)", values: d.daily.map((x) => x.downloads) },
              { key: "installs", color: "var(--green)", values: d.daily.map((x) => x.installs) },
            ]}
          />
          <div className="flex gap-4 px-3 pb-1 text-[12px] text-text-2">
            <span>
              <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-accent" />
              Website downloads
            </span>
            <span>
              <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-green" />
              New app installs
            </span>
          </div>
        </div>
      </Panel>

      <div className="grid gap-4 md:grid-cols-2">
        <Panel title="Downloads by country">
          <BarList items={d.downloadCountries.map((c) => ({ label: c.name, value: c.count }))} empty="No downloads recorded in this range." />
        </Panel>
        <Panel title="Installs by country">
          <BarList items={d.installCountries.map((c) => ({ label: c.name, value: c.count }))} empty="Installs appear once the app update with install tracking ships." />
        </Panel>
        <Panel title="Installs by platform">
          <BarList items={d.byPlatform.map((p) => ({ label: p.key === "ios" ? "iOS" : p.key[0].toUpperCase() + p.key.slice(1), value: p.count }))} />
        </Panel>
        <Panel title="App versions in use">
          <BarList items={d.versions.map((v) => ({ label: `v${v.key}`, value: v.count }))} />
        </Panel>
      </div>
    </div>
  );
}
