import Link from "next/link";
import { requireAdminProfile } from "@/lib/queries/session";
import { getDeveloperOverview } from "@/lib/queries/api-platform";
import { SERVICES } from "@/lib/api-platform/catalog";
import { AreaChart } from "@/components/charts/AreaChart";
import { Meter, Panel, StatCard, naira, shortDate } from "@/components/developers/shared";

export default async function DevelopersOverviewPage() {
  const { org } = await requireAdminProfile();
  const { account, daily, keyCount } = await getDeveloperOverview(org.id);
  const live = account.usage.live;
  const lowBalance = account.wallet.balance < account.wallet.lowBalanceAlert;
  const serviceName = new Map(SERVICES.map((s) => [s.key, s.name]));

  return (
    <div className="flex flex-col gap-4">
      {account.suspended && (
        <div className="rounded-2xl border border-red bg-red-weak p-4 text-[13px] text-red">
          API access is suspended{account.suspended.reason ? `: ${account.suspended.reason}` : ""}. Contact support to restore it.
        </div>
      )}
      {account.plan.lapsed && (
        <div className="rounded-2xl border border-amber bg-amber-weak p-4 text-[13px]">
          Your {account.plan.purchasedKey} plan has lapsed, so Free limits apply.{" "}
          <Link href="/developers/billing" className="font-semibold text-accent-text">
            Renew now →
          </Link>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Plan" value={account.plan.name} hint={account.plan.key === "free" ? "Upgrade for more calls" : `Renews ${shortDate(account.plan.currentPeriodEnd)}`} />
        <StatCard label="Live calls this month" value={live.calls.toLocaleString()} hint={`of ${live.limit.toLocaleString()}`} />
        <StatCard
          label="Wallet balance"
          value={naira(account.wallet.balance)}
          tone={lowBalance ? "amber" : undefined}
          hint={
            <Link href="/developers/billing" className="font-semibold text-accent-text">
              Top up →
            </Link>
          }
        />
        <StatCard label="Active keys" value={keyCount.live + keyCount.test} hint={`${keyCount.live} live · ${keyCount.test} sandbox`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <Panel title="Requests, last 30 days">
          <div className="px-3 pb-2 pt-3">
            <AreaChart
              idPrefix="devreq"
              height={210}
              months={daily.map((d, i) => (i % 6 === 0 ? new Date(d.date).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : ""))}
              series={[
                { key: "live", color: "var(--accent)", values: daily.map((d) => d.live) },
                { key: "test", color: "var(--amber)", values: daily.map((d) => d.test) },
              ]}
            />
            <div className="flex gap-4 px-3 pb-1 text-[12px] text-text-2">
              <span>
                <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-accent" />
                Live
              </span>
              <span>
                <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-amber" />
                Sandbox
              </span>
              <span>Errors: {daily.reduce((s, d) => s + d.errors, 0).toLocaleString()}</span>
            </div>
          </div>
        </Panel>
        <Panel title="This month">
          <div className="flex flex-col gap-4 p-5">
            <Meter label="Live calls" used={live.calls} limit={live.limit} />
            <Meter label="Sandbox calls" used={account.usage.test.calls} limit={account.usage.test.limit} />
            <div>
              <div className="mb-2 text-[11.5px] font-bold uppercase tracking-[0.03em] text-muted">Top APIs (live)</div>
              {live.byService.length === 0 ? (
                <div className="text-[12.5px] text-muted">No live calls yet.</div>
              ) : (
                <ul className="flex flex-col gap-1.5 text-[12.5px]">
                  {live.byService.slice(0, 6).map((s) => (
                    <li key={s.service} className="flex justify-between">
                      <span>{serviceName.get(s.service as never) ?? s.service}</span>
                      <span className="font-mono text-text-2">{s.calls.toLocaleString()}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </Panel>
      </div>

      <Panel title="Quick start">
        <div className="grid gap-4 p-5 md:grid-cols-3">
          {[
            { n: 1, title: "Create a sandbox key", body: "Sandbox keys (inv_test_) are free: nothing is charged, sent or changed.", href: "/developers/keys", cta: "Create key" },
            { n: 2, title: "Make your first call", body: "Generate a QR code — no setup needed.", href: "/api-docs", cta: "Open API reference" },
            { n: 3, title: "Go live", body: "Pick a plan, top up your wallet for SMS/KYC/shipping, then switch to a live key.", href: "/developers/billing", cta: "Plans & wallet" },
          ].map((s) => (
            <div key={s.n} className="rounded-xl border border-border-2 p-4">
              <div className="mb-1 flex h-6 w-6 items-center justify-center rounded-full bg-accent-weak text-[12px] font-bold text-accent-text">{s.n}</div>
              <div className="text-[13.5px] font-bold">{s.title}</div>
              <div className="mt-1 text-[12.5px] text-text-2">{s.body}</div>
              <Link href={s.href} className="mt-2 inline-block text-[12.5px] font-semibold text-accent-text">
                {s.cta} →
              </Link>
            </div>
          ))}
        </div>
        <pre className="mx-5 mb-5 overflow-x-auto rounded-xl bg-[#0b1220] p-4 font-mono text-[12px] leading-relaxed text-[#dbe5ff]">
{`curl -X POST ${process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.royalinventra.com.ng"}/api/v1/barcode/generate \\
  -H "Authorization: Bearer inv_test_..." \\
  -H "Content-Type: application/json" \\
  -d '{"type":"qrcode","text":"https://www.royalinventra.com.ng","format":"png"}'`}
        </pre>
      </Panel>
    </div>
  );
}
