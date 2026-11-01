"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

const HEARTBEAT_THROTTLE_SECONDS = 45;

// Cheap "I'm still here" ping the presence provider calls on a timer. The
// `.lt()` guard means most calls are a no-op write (no matching row) instead
// of an unconditional UPDATE on every heartbeat.
export async function touchLastSeen() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;

  const cutoff = new Date(Date.now() - HEARTBEAT_THROTTLE_SECONDS * 1000).toISOString();
  await supabase
    .from("profiles")
    .update({ last_active_at: new Date().toISOString() })
    .eq("id", user.id)
    .or(`last_active_at.is.null,last_active_at.lt.${cutoff}`);
}

// Links this browser's anonymous page views to the signed-in user, so the
// admin center can show where users are. Runs once per app load, inside an
// authenticated server action where the proxy has already refreshed the
// session.
export async function linkVisitorToUser(visitorId: string) {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(visitorId)) return;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;
  await createAdminClient().from("site_visits").update({ user_id: user.id }).eq("visitor_id", visitorId).is("user_id", null);
}
