import { getTrafficStats } from "@/lib/queries/platform-analytics";
import { AreaChart } from "@/components/charts/AreaChart";
import { BarList } from "@/components/admin/BarList";
import { RangePicker } from "@/components/admin/AdminNav";
import { Panel, StatCard } from "@/components/developers/shared";

function readDays(raw?: string) {
  const n = Number(raw);
  return [7, 30, 90].includes(n) ? n : 30;
}

export default async function AdminTrafficPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const days = readDays((await searchParams).days);
  const t = await getTrafficStats(days);
  const step = Math.max(1, Math.ceil(t.daily.length / 8));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <div className="text-[13px] text-text-2">Unique visitors are counted per browser. Bots are excluded; IP addresses are never stored.</div>
        <RangePicker days={days} basePath="/admin/traffic" />
      </div>
      {t.capped && <div className="rounded-xl bg-amber-weak px-4 py-2 text-[12.5px]">Showing the most recent 100,000 page views in this range.</div>}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <StatCard label="Unique visitors" value={t.visitors.toLocaleString()} />
        <StatCard label="Page views" value={t.pageViews.toLocaleString()} />
        <StatCard label="Sessions" value={t.sessions.toLocaleString()} />
        <StatCard label="Visitors today" value={t.visitorsToday.toLocaleString()} />
        <StatCard label="Signed-in users" value={t.signedInVisitors.toLocaleString()} hint="Logged in while visiting" />
      </div>

      <Panel title={`Visitors and page views, last ${days} days`}>
        <div className="px-3 pb-2 pt-3">
          <AreaChart
            idPrefix="traffic"
            height={230}
            months={t.daily.map((d, i) => (i % (step * 2) === 0 ? new Date(d.date).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : ""))}
            series={[
              { key: "views", color: "var(--accent-2)", values: t.daily.map((d) => d.views) },
              { key: "visitors", color: "var(--accent)", values: t.daily.map((d) => d.visitors) },
            ]}
          />
          <div className="flex gap-4 px-3 pb-1 text-[12px] text-text-2">
            <span>
              <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-accent" />
              Unique visitors
            </span>
            <span>
              <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-accent-2" />
              Page views
            </span>
          </div>
        </div>
      </Panel>

      <div className="grid gap-4 md:grid-cols-2">
        <Panel title="Visitors by country">
          <BarList items={t.countries.map((c) => ({ label: c.name, value: c.count }))} empty="Locations appear once the site runs on Vercel." />
        </Panel>
        <Panel title="Visitors by city">
          <BarList items={t.cities.map((c) => ({ label: c.key, value: c.count }))} empty="Locations appear once the site runs on Vercel." />
        </Panel>
        <Panel title="Top pages">
          <BarList items={t.topPages.map((p) => ({ label: p.key, value: p.count }))} />
        </Panel>
        <Panel title="Where visitors came from">
          <BarList items={t.referrers.map((r) => ({ label: r.key, value: r.count }))} />
        </Panel>
        <Panel title="Devices">
          <BarList items={t.devices.map((d) => ({ label: d.key[0].toUpperCase() + d.key.slice(1), value: d.count }))} />
        </Panel>
        <Panel title="Browsers">
          <BarList items={t.browsers.map((b) => ({ label: b.key, value: b.count }))} />
        </Panel>
        {t.campaigns.length > 0 && (
          <Panel title="Campaigns (UTM)" className="md:col-span-2">
            <BarList items={t.campaigns.map((c) => ({ label: c.key, value: c.count }))} />
          </Panel>
        )}
      </div>
    </div>
  );
}
