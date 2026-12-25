import type { NextConfig } from "next";

// Product images are served from this project's Supabase Storage public
// bucket (see lib/actions/products.ts:uploadProductImage) — next/image needs
// the host allow-listed to optimize them. Derived from the same env var
// every other Supabase client already uses, so it never drifts out of sync.
const supabaseHostname = process.env.NEXT_PUBLIC_SUPABASE_URL
  ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname
  : undefined;

// Pragmatic CSP, not a maximal one: 'unsafe-inline'/'unsafe-eval' on
// script-src are still needed because Next.js's own hydration inline
// scripts aren't nonce-tagged here (that requires per-request nonces
// wired through middleware, a bigger change needing live browser
// verification this environment can't do). Still meaningfully restricts
// which *domains* can load a script/style/connect/frame at all — the
// main thing that blocks a leaked-secret or injected-script attack from
// exfiltrating to an attacker-controlled origin. unpkg.com is allow-listed
// only for app/api-docs's Swagger UI (the one page in the app that loads
// it from a CDN instead of bundling it).
// No advertising on the website (Google AdSense was removed on 25 Dec 2026),
// so every page gets the same strict policy. (Ads in the mobile app come from
// AdMob, which isn't affected by the website's headers.)
function buildCsp() {
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline' 'unsafe-eval' https://unpkg.com`,
    `style-src 'self' 'unsafe-inline' https://unpkg.com`,
    // Ads come from many advertiser hosts, so any https image is allowed on the ad pages.
    `img-src 'self' data: blob:${supabaseHostname ? ` https://${supabaseHostname}` : ""} https://storage.googleapis.com`,
    "font-src 'self' data:",
    `connect-src 'self'${supabaseHostname ? ` https://${supabaseHostname} wss://${supabaseHostname}` : ""}`,
    "frame-ancestors 'none'",
    "form-action 'self'",
    "base-uri 'self'",
    "object-src 'none'",
  ].join("; ");
}

const csp = buildCsp();

const otherHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), interest-cohort=()" },
];
const securityHeaders = [{ key: "Content-Security-Policy", value: csp }, ...otherHeaders];

const nextConfig: NextConfig = {
  // Don't advertise the framework: drops the "X-Powered-By: Next.js" header.
  poweredByHeader: false,
  images: {
    remotePatterns: supabaseHostname
      ? [{ protocol: "https", hostname: supabaseHostname, pathname: "/storage/v1/object/public/**" }]
      : [],
  },
  // Self-hosted (Royalman Cloud): the bare domain goes to www, as Vercel's
  // domain settings used to do.
  async redirects() {
    return [
      // API calls (Paystack and other webhooks, the mobile app) are served on
      // either address: a webhook sender doesn't follow redirects, so a
      // payment notice sent to the bare domain would otherwise be lost.
      {
        source: "/:path((?!api/).*)",
        has: [{ type: "host", value: "royalinventra.com.ng" }],
        destination: "https://www.royalinventra.com.ng/:path*",
        permanent: true,
      },
      // Plain http (Cloudflare passes the visitor's scheme through the
      // tunnel): send it to the secure address so Google sees one copy.
      // API calls too (308 keeps the method and body): the mobile app and
      // webhook senders are all set to https addresses, so only a stray
      // plain-http call is ever sent along.
      {
        source: "/:path*",
        has: [{ type: "header", key: "x-forwarded-proto", value: "http" }],
        destination: "https://www.royalinventra.com.ng/:path*",
        permanent: true,
      },
    ];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // The offline helper must always be checked for updates, never kept
      // by Cloudflare or the browser, or a fix could take days to reach tills.
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Cloudflare-CDN-Cache-Control", value: "no-store" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      // The health check is public and carries nothing private, so any
      // website may read it from the browser (status pages, monitors).
      {
        source: "/api/health",
        headers: [
          { key: "Access-Control-Allow-Origin", value: "*" },
          { key: "Access-Control-Allow-Methods", value: "GET, OPTIONS" },
        ],
      },
      // Lets Cloudflare (and only Cloudflare) keep a shop's front page for
      // 60 seconds, so prices and stock are never older than that. Browsers
      // still get Next's own no-store Cache-Control. Only the front page:
      // order and Scan & Go pages must stay live. Skipped for the app
      // router's data requests so they are never stored as the page itself.
      {
        source: "/shop/:slug",
        missing: [{ type: "header", key: "rsc" }],
        headers: [{ key: "Cloudflare-CDN-Cache-Control", value: "max-age=60" }],
      },
    ];
  },
};

export default nextConfig;
