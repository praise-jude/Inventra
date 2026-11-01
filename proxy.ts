import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";
import { disabledPaths, isPathDisabled } from "@/lib/feature-flags";

// api/mobile/* is bearer-token authenticated (see lib/mobile-auth.ts), not
// cookie-session, so it never needs the Supabase auth-redirect gate below —
// but as the only cross-origin caller (the Expo app's web build runs on its
// own dev-server/hosting origin, not this one), it's the only api/ surface
// that needs CORS handling: a browser blocks the real POST entirely unless
// the OPTIONS preflight for it succeeds first. Native builds never hit this
// (no CORS enforcement outside a browser), which is why it went unnoticed
// until the web build was actually exercised end-to-end.
const MOBILE_API_PREFIX = "/api/mobile/";
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

// App modules switched off in the admin center (/admin/features). Read
// with the anon key (platform_feature_flags is publicly readable) and
// cached per instance for 30s, so this adds no database round trip to
// almost every request. Fails open: if the read fails, nothing is blocked.
let flagCache: { at: number; paths: string[] } | null = null;
async function blockedPaths(): Promise<string[]> {
  if (flagCache && Date.now() - flagCache.at < 30_000) return flagCache.paths;
  try {
    const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/platform_feature_flags?select=key&enabled=eq.false`, {
      headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, Authorization: `Bearer ${process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY}` },
      signal: AbortSignal.timeout(2000),
    });
    const rows: { key: string }[] = res.ok ? await res.json() : [];
    flagCache = { at: Date.now(), paths: disabledPaths(rows.map((r) => r.key)) };
  } catch {
    flagCache = { at: Date.now(), paths: flagCache?.paths ?? [] };
  }
  return flagCache.paths;
}

export async function proxy(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith(MOBILE_API_PREFIX)) {
    if (request.method === "OPTIONS") {
      return new NextResponse(null, { status: 204, headers: corsHeaders });
    }
    const response = NextResponse.next();
    for (const [key, value] of Object.entries(corsHeaders)) response.headers.set(key, value);
    return response;
  }
  if (isPathDisabled(request.nextUrl.pathname, await blockedPaths())) {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    url.search = "?unavailable=1";
    return NextResponse.redirect(url);
  }
  return updateSession(request);
}

export const config = {
  // api/ (minus api/mobile/, handled above) is excluded: the Paystack
  // webhook and cron routes authenticate themselves (signature / bearer
  // secret) and have no Supabase user session to check — running the
  // auth/onboarding/subscription gate against them would just redirect
  // every call to /login. .txt/.xml are excluded so crawlers can read
  // robots.txt, sitemap.xml and AdMob's app-ads.txt without a login.
  matcher: ["/((?!api/(?!mobile/)|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|txt|xml)$).*)"],
};
