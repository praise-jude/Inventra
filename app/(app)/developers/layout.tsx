import { requireAdminProfile } from "@/lib/queries/session";
import { DevelopersTabs } from "@/components/developers/DevelopersTabs";
import { SERVICES } from "@/lib/api-platform/catalog";

export default async function DevelopersLayout({ children }: { children: React.ReactNode }) {
  await requireAdminProfile();

  return (
    <div className="max-w-[1040px] animate-fade-up">
      <div className="mb-[18px] flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-[22px] font-bold tracking-tight">Developers</div>
          <div className="mt-[3px] text-text-2">{SERVICES.length} APIs for payments, bills, messaging, KYC, AI, inventory and more — one key, one bill.</div>
        </div>
        <div className="flex gap-3 text-[12.5px] font-semibold">
          <a href="/api-docs" target="_blank" rel="noreferrer" className="text-accent-text">
            API reference ↗
          </a>
          <a href="/api-platform" target="_blank" rel="noreferrer" className="text-accent-text">
            Catalogue &amp; pricing ↗
          </a>
        </div>
      </div>
      <DevelopersTabs />
      {children}
    </div>
  );
}
