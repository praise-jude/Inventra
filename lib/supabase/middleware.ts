import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const AUTH_ROUTES = [
  "/login",
  "/signup",
  "/forgot-password",
  "/reset-password",
  "/auth/callback",
  "/accept-invite",
  "/terms",
  "/about",
  "/privacy",
  "/api-docs",
  // Public API Platform catalogue + pricing (the in-app /developers area
  // is the authenticated side).
  "/api-platform",
  // Public customer-facing shops and email unsubscribe links.
  "/shop",
  "/unsubscribe",
  // Debt payment links sent to customers who owe a business.
  "/pay/",
  // Pay-by-QR-code page customers reach by scanning a shop's code.
  "/p/",
  // Must stay reachable regardless of auth/onboarding/subscription state —
  // Google Play requires the account-deletion link to work for logged-out
  // visitors and blocked/unpaid accounts alike, not just fully onboarded ones.
  "/delete-account",
  // The public APK download page — explicitly required to work without an
  // account ("never require a website account before downloading the
  // APK"). Was missing from this list since the page was first added, so
  // logged-out visitors were being redirected to /login instead.
  "/download",
];

// Top-level sections of the signed-in app. A logged-out visitor to any of
// these is sent to /login; any other unknown address is left to Next.js so
// it gets a real 404 (a redirect to /login reads as a soft 404 to Google).
// Add new top-level app sections here. Pages still do their own auth check.
const APP_SECTIONS = new Set([
  "account", "approvals", "audit-log", "billing", "branch-staff", "cash-register", "dashboard", "debtors",
  "developers", "expenses", "inventory", "invoices", "notifications", "onboarding", "online-shop", "products",
  "reports", "sales", "settings", "support", "transfers", "admin", "pending-approval", "subscription-required", "auth",
]);

const ONBOARDING_ROUTE = "/onboarding/complete";
const ONBOARDED_COOKIE = "inv_onboarded";
// Platform-admin dashboard (requirePlatformAdmin() in lib/queries/session.ts
// does the real, server-side authorization check) — exempt from org-scoped
// onboarding gating entirely, since it's cross-org.
const ADMIN_ROUTE = "/admin";

export async function updateSession(request: NextRequest) {
  // Speculative — the app router fires these ahead of a real navigation and
  // discards the response if the user never clicks through. Running the
  // Supabase session check here too meant every navigation could spawn
  // several concurrent auth.getUser() calls sharing one refresh-token
  // cookie; since Supabase rotates refresh tokens on use, the losers got
  // "Refresh Token Not Found" and redirected to /login while a sibling
  // request that won the race redirected back to /dashboard — a real
  // incident on 2026-08-26 09:16 UTC that read as an infinite redirect
  // loop. The real navigation request (no prefetch header) still runs the
  // full check below, so skipping it here doesn't weaken auth.
  if (request.headers.get("next-router-prefetch") || request.headers.get("purpose") === "prefetch") {
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // This middleware runs on every request to a protected route. An
  // uncaught exception here (a transient Supabase API hiccup, a network
  // blip) isn't caught by app/error.tsx or global-error.tsx the way a
  // page-render failure is — it fails the request outright, at the edge,
  // before the React tree even starts. Every protected page already does
  // its own auth check (requireProfile()/requireXProfile() in
  // lib/queries/session.ts) which IS covered by those error boundaries,
  // so on a transient failure here it's safer to fail open (let the
  // request through) than to crash every protected route uniformly.
  //
  // getClaims() checks the session token's signature locally (the signing
  // keys are cached in memory) and refreshes an expired token, instead of
  // asking Supabase's auth server on every navigation like getUser() did.
  // The database is in Ireland and the web server is not, so that was a
  // ~150ms round trip on every page.
  let user: { id: string } | null = null;
  try {
    const { data } = await supabase.auth.getClaims();
    user = data?.claims?.sub ? { id: data.claims.sub } : null;
  } catch (err) {
    console.error("[Inventra middleware] auth.getClaims() failed:", err);
    return supabaseResponse;
  }

  const path = request.nextUrl.pathname;
  // Exact match (not startsWith) — "/" is the public marketing landing page
  // for logged-out visitors (see app/page.tsx), but must not swallow every
  // other route the way a prefix match would.
  const isAuthRoute = path === "/" || AUTH_ROUTES.some((r) => path.startsWith(r));

  if (!user) {
    if (!isAuthRoute && !APP_SECTIONS.has(path.split("/")[1] ?? "")) return supabaseResponse;
    if (!isAuthRoute) {
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      return NextResponse.redirect(url);
    }
    return supabaseResponse;
  }

  // Password auth alone sets a valid (AAL1) session cookie immediately —
  // without this check, a user with MFA enabled could skip the login
  // page's challenge screen entirely by navigating straight to a
  // protected route in a new tab right after entering their password.
  //
  // Fired concurrently with the access-gate RPC below instead of
  // sequentially — neither depends on the other's result. The gate RPC is
  // only actually requested when this request will use it (skipped for
  // auth routes and /admin, matching the isAuthRoute/ADMIN_ROUTE checks
  // that used to gate it further down), so this doesn't waste a round
  // trip on paths that never needed the gate anyway. The one remaining
  // waste case — an MFA step-up redirect firing right after — still
  // requested the gate concurrently for nothing, but that's rare enough
  // to accept for cutting a full round trip off the common path.
  // Once a user has finished onboarding it never comes back, so remember
  // that in a cookie (tied to the user id) and skip the gate round trip on
  // later navigations. Forging it only skips the user's own onboarding
  // reminder; it grants no access.
  const onboardedCookie = request.cookies.get(ONBOARDED_COOKIE)?.value === user.id;
  const needsGate = !isAuthRoute && !path.startsWith(ADMIN_ROUTE) && !(onboardedCookie && path !== ONBOARDING_ROUTE);
  const [aalResult, gateResult] = await Promise.all([
    supabase.auth.mfa.getAuthenticatorAssuranceLevel().catch((err) => {
      console.error("[Inventra middleware] mfa.getAuthenticatorAssuranceLevel() failed:", err);
      return null;
    }),
    needsGate
      ? Promise.resolve(supabase.rpc("get_access_gate_state")).catch((err) => {
          console.error("[Inventra middleware] get_access_gate_state failed:", err);
          return null;
        })
      : Promise.resolve(null),
  ]);

  const aal = aalResult?.data;
  const needsMfaStepUp = aal?.nextLevel === "aal2" && aal.nextLevel !== aal.currentLevel;
  if (needsMfaStepUp && path !== "/login") {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    // Signals the login page to open straight into the authenticator-code
    // screen — needed for any AAL1 session that never went through the
    // password form's own client-side step-up branch, e.g. Google OAuth,
    // which does a full-page round trip and remounts the page fresh.
    url.searchParams.set("mfa", "1");
    return NextResponse.redirect(url);
  }

  if (path.startsWith(ADMIN_ROUTE)) {
    return supabaseResponse;
  }

  if (!isAuthRoute) {
    // get_access_gate_state() left-joins profiles/organizations/
    // subscriptions in one round trip. See
    // supabase/migrations/20260711090000_access_gate_rpc.sql. A transient
    // failure here falls through without redirecting — requireProfile()
    // and the (onboarding) layout's own checks re-verify this server-side
    // on the actual page, this is just a fast-path redirect optimization.
    const gate: { profile_exists?: boolean; terms_accepted?: boolean; country?: string | null } | null =
      gateResult?.data ?? null;

    // Make sure signup/OAuth onboarding gaps (business country/currency,
    // terms acceptance) are filled in before letting the user any further
    // into the app. This is the only forced gate left — Phase F retired
    // the mandatory card/trial/subscription-block gate that used to sit
    // here: every org now has full app access on the Free plan the moment
    // onboarding is complete, and Premium (lib/entitlements.ts) is a pure
    // opt-in upgrade with no forced redirect of its own. A lapsed Premium
    // subscription falls back to Free limits, it doesn't lock anyone out.
    let needsOnboarding = gate !== null && (!gate.profile_exists || !gate.terms_accepted);
    if (gate?.profile_exists && gate.terms_accepted) {
      needsOnboarding = !gate.country;
    }

    if (needsOnboarding && path !== ONBOARDING_ROUTE) {
      const url = request.nextUrl.clone();
      url.pathname = ONBOARDING_ROUTE;
      return NextResponse.redirect(url);
    }
    if (gate && !needsOnboarding && !onboardedCookie) {
      supabaseResponse.cookies.set(ONBOARDED_COOKIE, user.id, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 365 });
    }
    if (needsOnboarding && onboardedCookie) {
      supabaseResponse.cookies.delete(ONBOARDED_COOKIE);
    }
    if (gate && !needsOnboarding && path === ONBOARDING_ROUTE) {
      const url = request.nextUrl.clone();
      url.pathname = "/dashboard";
      return NextResponse.redirect(url);
    }
  } else if (
    (path === "/login" || path === "/signup") &&
    !needsMfaStepUp &&
    !request.nextUrl.searchParams.has("suspended") &&
    !request.nextUrl.searchParams.has("rejected")
  ) {
    // Already fully authenticated — bounce to the app. Skipped while an
    // MFA step-up is still pending, or this would infinite-loop against
    // the needsMfaStepUp redirect-to-/login above. Also skipped for
    // ?suspended=1/?rejected=1: requireProfile() (lib/queries/session.ts)
    // sends a suspended/rejected profile here on every protected-route
    // visit even though their Supabase session is still perfectly valid —
    // suspension is an app-level profile flag, not an auth-level ban, and
    // get_access_gate_state() has no visibility into it. Without this
    // guard, this branch would bounce that still-authenticated request
    // straight back to /dashboard, which requireProfile() sends right
    // back here — a real, fully server-side infinite redirect loop for
    // any suspended or rejected account. (Found by code inspection while
    // investigating a different reported redirect loop; no account was
    // actually in this state at the time.)
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}
