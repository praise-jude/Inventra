"use server";

import { headers } from "next/headers";
import { createClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { geoFromHeaders } from "@/lib/analytics/geo";

// Fire-and-forget click tracking for the Android APK download button — the
// only "write" this codebase's public marketing pages do. Not behind
// auth, so it uses the same plain anon-key client as
// lib/queries/platform-stats.ts's read side rather than the cookie-based
// server client.
export async function recordApkDownload(): Promise<void> {
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
  const { error } = await supabase.rpc("increment_platform_download", { p_platform: "android" });
  if (error) console.error("[Inventra] recordApkDownload failed:", error);
  // Per-download row with location for the admin center's Downloads tab
  // (the counter above stays the public-facing total).
  const { error: eventError } = await createAdminClient()
    .from("app_download_events")
    .insert({ platform: "android", ...geoFromHeaders(await headers()) });
  if (eventError) console.error("[Inventra] app_download_events insert failed:", eventError);
}
