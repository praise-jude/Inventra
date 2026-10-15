import { getApiPlatformAdminStats } from "@/lib/queries/platform-analytics";
import { SERVICES } from "@/lib/api-platform/catalog";
import { BarList } from "@/components/admin/BarList";
import { AdminApiClient } from "@/components/admin/AdminApiClient";
import { Panel, StatCard, naira } from "@/components/developers/shared";

export default async function AdminApiPage() {
  const s = await getApiPlatformAdminStats();
  const name = new Map(SERVICES.map((x) => [x.key as string, x.name]));
  // Cash actually collected. Usage charges are spent from top-ups already
  // counted here, so they're shown separately rather than added again.
  const collected = s.revenue.plans + s.revenue.topups + s.revenue.paymentFees;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="API plan revenue" value={naira(s.revenue.plans)} hint={`${naira(s.revenue30d.plans)} in 30 days`} />
        <StatCard label="Wallet top-ups" value={naira(s.revenue.topups)} hint={`${naira(s.revenue30d.topups)} in 30 days`} />
        <StatCard label="Usage charged" value={naira(s.revenue.usageCharged)} hint="SMS, KYC, shipping, chatbot" />
        <StatCard label="Payment fees earned" value={naira(s.revenue.paymentFees)} hint={`${naira(s.revenue30d.paymentFees)} in 30 days`} />
        <StatCard label="Total collected" value={naira(collected)} hint="Plans + top-ups + payment fees" tone="green" />
        <StatCard label="Unspent wallet balances" value={naira(s.revenue.walletLiability)} hint="Owed to customers as future usage" />
        <StatCard label="Paying API accounts" value={s.payingAccounts} />
        <StatCard label="API calls" value={s.callsToday.toLocaleString()} hint={`today · ${s.calls30d.toLocaleString()} in 30 days`} />
      </div>
      <div className="text-[12px] text-muted">
        Usage charged is wallet money spent on pay-per-use APIs. Your margin on it is that amount minus what Termii, Dojah, Shipbubble and Anthropic bill you.
      </div>

      <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        <Panel title="API customers">
          <AdminApiClient accounts={s.accounts} />
        </Panel>
        <Panel title="Live calls this month by API">
          <BarList items={s.byService.map((b) => ({ label: name.get(b.key) ?? b.key, value: b.count }))} empty="No live calls this month." />
        </Panel>
      </div>
    </div>
  );
}
