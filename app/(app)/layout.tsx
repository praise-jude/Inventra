import { cookies } from "next/headers";
import { requireProfile } from "@/lib/queries/session";
import { getStockBadgeCounts } from "@/lib/queries/dashboard";
import { getEntitlements } from "@/lib/entitlements";
import { createClient } from "@/lib/supabase/server";
import { ToastProvider } from "@/components/app/ToastProvider";
import { WorkspaceProvider } from "@/components/app/CurrencyProvider";
import { PresenceProvider } from "@/components/app/PresenceProvider";
import { PaymentAlerts } from "@/components/app/PaymentAlerts";
import { OfflineSalesBar } from "@/components/app/OfflineSalesBar";
import { RegisterServiceWorker } from "@/components/app/RegisterServiceWorker";
import { EntitlementsProvider } from "@/components/billing/EntitlementsProvider";
import { Shell } from "@/components/app/Shell";
import { getDisabledFlags } from "@/lib/feature-flags-server";
import { disabledPaths } from "@/lib/feature-flags";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  // requireProfile() runs concurrently with the other three instead of
  // being awaited first — none of them read profile/org, they're scoped
  // entirely by the request's own session cookie via RLS, so there's no
  // real dependency forcing this to be sequential. Cuts one full
  // requireProfile() round trip off every protected-route page load. If
  // requireProfile() redirects (suspended/rejected/awaiting-approval —
  // rare), the other three still resolve but their results are simply
  // discarded along with this render.
  const [{ profile, org }, stockBadge, entitlements, canViewSupplyRecords, disabledFlags] = await Promise.all([
    requireProfile(),
    getStockBadgeCounts(),
    getEntitlements(),
    supabase.rpc("has_permission", { p_module: "supply_records", p_action: "view" }).then((r) => r.data === true),
    getDisabledFlags(),
  ]);
  const cookieStore = await cookies();
  const initialTheme = cookieStore.get("theme")?.value === "dark" ? "dark" : "light";

  const initials = `${profile.first_name[0] ?? ""}${profile.last_name[0] ?? ""}`.toUpperCase();
  const inventoryBadge = stockBadge.lowStockCount + stockBadge.outOfStockCount;

  return (
    <WorkspaceProvider currency={org.currency} timezone={org.timezone}>
      <EntitlementsProvider entitlements={entitlements}>
        <ToastProvider>
          <RegisterServiceWorker userId={profile.id} />
          {profile.role !== "warehouse" && !disabledFlags.has("module_bank_transfers") && <PaymentAlerts orgId={profile.org_id} />}
          <PresenceProvider
            userId={profile.id}
            orgId={profile.org_id}
            name={`${profile.first_name} ${profile.last_name}`}
            role={profile.role}
          >
            <Shell
              orgName={org.name}
              plan={org.plan}
              tier={entitlements.tier}
              inventoryBadge={inventoryBadge}
              canViewSupplyRecords={canViewSupplyRecords}
              initials={initials}
              firstName={profile.first_name}
              initialTheme={initialTheme}
              role={profile.role}
              hiddenPaths={disabledPaths(disabledFlags)}
              isPlatformAdmin={(process.env.PLATFORM_ADMIN_EMAILS ?? "")
                .split(",")
                .map((e) => e.trim().toLowerCase())
                .includes(profile.email.toLowerCase())}
            >
              {profile.role !== "warehouse" && <OfflineSalesBar userId={profile.id} />}
              {children}
            </Shell>
          </PresenceProvider>
        </ToastProvider>
      </EntitlementsProvider>
    </WorkspaceProvider>
  );
}
