import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { geoFromHeaders } from "@/lib/analytics/geo";
import { isFeatureEnabled } from "@/lib/feature-flags-server";

// Called by the mobile app on every launch (royal-inventra
// src/lib/install-tracking.ts). The first call for an installId is a new
// install; later calls bump open_count/last_seen. The bearer token is
// optional — when the user is signed in we link the install to them.
// CORS for the Expo web build is handled by proxy.ts (api/mobile/*).

const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export async function POST(req: NextRequest) {
  if (!(await isFeatureEnabled("install_tracking"))) return NextResponse.json({ ok: true, tracked: false });
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const installId = typeof body.installId === "string" && ID_RE.test(body.installId) ? body.installId : null;
  const platform = body.platform === "android" || body.platform === "ios" || body.platform === "web" ? body.platform : null;
  if (!installId || !platform) return NextResponse.json({ error: "installId and platform (android|ios|web) are required." }, { status: 400 });
  const str = (v: unknown, max: number) => (typeof v === "string" && v ? v.slice(0, max) : null);

  let userId: string | null = null;
  const token = req.headers.get("authorization")?.replace(/^Bearer /, "");
  if (token) {
    const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
    const { data } = await anon.auth.getUser(token).catch(() => ({ data: { user: null } }));
    userId = data.user?.id ?? null;
  }

  const admin = createAdminClient();
  const geo = geoFromHeaders(req.headers);
  const now = new Date().toISOString();
  const { data: existing } = await admin.from("app_installs").select("open_count, user_id").eq("install_id", installId).maybeSingle();
  const fields = {
    platform,
    app_version: str(body.appVersion, 30),
    device_model: str(body.deviceModel, 80),
    os_version: str(body.osVersion, 30),
    ...(geo.country ? geo : {}),
    last_seen_at: now,
  };
  const { error } = existing
    ? await admin
        .from("app_installs")
        .update({ ...fields, open_count: existing.open_count + 1, user_id: userId ?? existing.user_id })
        .eq("install_id", installId)
    : await admin.from("app_installs").insert({ install_id: installId, ...fields, user_id: userId, first_seen_at: now });
  if (error) {
    console.error("[Inventra] app_installs upsert failed:", error.message);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
  return NextResponse.json({ ok: true, newInstall: !existing });
}
