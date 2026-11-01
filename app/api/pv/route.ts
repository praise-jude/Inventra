import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { geoFromHeaders, isBot, parseUserAgent } from "@/lib/analytics/geo";
import { isFeatureEnabled } from "@/lib/feature-flags-server";

// First-party page-view beacon for the platform admin's Traffic tab (sent
// by components/analytics/SiteTracker.tsx). Unauthenticated by design;
// inputs are length-capped and bots are dropped. Deliberately never touches
// the auth session: a Supabase client here could rotate the refresh token
// and discard it. Visits are linked to a user by linkVisitorToUser() from
// inside the app instead. Not named "track" because ad blockers block that.

const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export async function POST(req: NextRequest) {
  const ua = req.headers.get("user-agent");
  if (isBot(ua) || !(await isFeatureEnabled("site_tracking"))) return new NextResponse(null, { status: 204 });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return new NextResponse(null, { status: 204 });
  }
  const visitorId = typeof body.visitorId === "string" && ID_RE.test(body.visitorId) ? body.visitorId : null;
  const path = typeof body.path === "string" && body.path.startsWith("/") ? body.path.slice(0, 300) : null;
  if (!visitorId || !path) return new NextResponse(null, { status: 204 });
  const str = (v: unknown, max: number) => (typeof v === "string" && v ? v.slice(0, max) : null);

  const referrer = str(body.referrer, 300);
  const ownHost = req.nextUrl.host;
  const { device, browser, os } = parseUserAgent(ua!);
  const { error } = await createAdminClient()
    .from("site_visits")
    .insert({
      visitor_id: visitorId,
      session_id: typeof body.sessionId === "string" && ID_RE.test(body.sessionId) ? body.sessionId : null,
      path,
      referrer: referrer && !referrer.includes(ownHost) ? referrer : null,
      utm_source: str(body.utmSource, 100),
      utm_medium: str(body.utmMedium, 100),
      utm_campaign: str(body.utmCampaign, 100),
      ...geoFromHeaders(req.headers),
      device,
      browser,
      os,
    });
  if (error) console.error("[Inventra] site_visits insert failed:", error.message);
  return new NextResponse(null, { status: 204 });
}
