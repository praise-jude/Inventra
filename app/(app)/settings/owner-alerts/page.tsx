import { requireAdminProfile } from "@/lib/queries/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { OwnerAlertsClient } from "@/components/settings/OwnerAlertsClient";

export default async function OwnerAlertsPage() {
  const { profile, org } = await requireAdminProfile();
  const admin = createAdminClient();
  const [{ data }, { data: premium }, { data: recent }] = await Promise.all([
    admin.from("owner_alert_settings").select("*").eq("org_id", org.id).maybeSingle(),
    admin.rpc("org_is_premium", { p_org_id: org.id }),
    admin.from("owner_alerts").select("id, kind, details, created_at").eq("org_id", org.id).order("created_at", { ascending: false }).limit(20),
  ]);
  return (
    <OwnerAlertsClient
      isOwner={profile.role === "owner"}
      isPremium={premium === true}
      currency={org.currency}
      initial={{
        dailyReport: data?.daily_report ?? true,
        instantAlerts: data?.instant_alerts ?? true,
        alertPhone: data?.alert_phone ?? "",
        discountAlertPct: Number(data?.discount_alert_pct ?? 20),
      }}
      recent={(recent ?? []).map((r) => ({ id: r.id, kind: r.kind, details: r.details, createdAt: r.created_at }))}
    />
  );
}
