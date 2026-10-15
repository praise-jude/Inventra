import { createAdminClient } from "@/lib/supabase/admin";
import { FeatureSwitchesClient, type FlagState } from "@/components/admin/FeatureSwitchesClient";

export const dynamic = "force-dynamic";

export default async function AdminFeaturesPage() {
  const { data } = await createAdminClient().from("platform_feature_flags").select("key, enabled, updated_at, updated_by");
  const initial: Record<string, FlagState> = {};
  for (const r of data ?? []) initial[r.key] = { enabled: r.enabled, updatedAt: r.updated_at, updatedBy: r.updated_by };
  return <FeatureSwitchesClient initial={initial} />;
}
