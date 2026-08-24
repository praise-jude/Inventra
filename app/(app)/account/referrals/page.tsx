import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/queries/session";
import { PersonalReferralCard } from "@/components/account/PersonalReferralCard";

// Deliberately NOT under /settings (requireAdminProfile-gated) — this is an
// individual's own code, so every role needs to reach it, same reasoning as
// account/security/page.tsx.
export default async function AccountReferralsPage() {
  const { profile } = await requireProfile();

  const supabase = await createClient();
  const { data: referredOrgs } = await supabase
    .from("organizations")
    .select("id, name, created_at")
    .eq("referred_by_profile_id", profile.id)
    .order("created_at", { ascending: false });

  return <PersonalReferralCard code={profile.referral_code} referredOrgs={referredOrgs ?? []} />;
}
