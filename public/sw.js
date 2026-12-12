// Royal Inventra offline helper. Lets the till (/sales/new) open with no
// network: the page is kept from the last online visit, and the site's
// code and fonts are kept as they're downloaded. Nothing else is stored:
// other pages, data requests and every POST go straight to the network.
// Sales made offline are kept by the page itself (lib/offline/sales-queue.ts).

const VERSION = "v1";
const STATIC_CACHE = `inv-static-${VERSION}`;
const PAGE_CACHE = `inv-pages-${VERSION}`;
const TILL = "/sales/new";
const MAX_STATIC = 400;

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([STATIC_CACHE, PAGE_CACHE]);
      for (const key of await caches.keys()) if (!keep.has(key)) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

function isStatic(url) {
  return url.pathname.startsWith("/_next/static/") || /\.(?:woff2?|svg|png|ico)$/.test(url.pathname);
}

async function trim(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_STATIC; i++) await cache.delete(keys[i]);
}

async function cacheFirst(request) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok && res.type === "basic") {
    await cache.put(request, res.clone());
    void trim(cache);
  }
  return res;
}

const OFFLINE_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>No network | Inventra</title>
<style>body{font-family:system-ui,sans-serif;background:#f8fafc;color:#111827;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center}a{display:inline-block;margin-top:16px;background:#2563eb;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:600}</style></head>
<body><div><h1>No network</h1><p>This page needs the internet. You can still sell: the till saves sales on this device and sends them when the network is back.</p><a href="${TILL}">Open the till</a></div></body></html>`;

async function page(request, url) {
  const cache = await caches.open(PAGE_CACHE);
  // Signing out or in: forget the saved till page, it belongs to that user.
  if (url.pathname === "/login" || url.pathname === "/logout") await cache.delete(TILL);
  try {
    const res = await fetch(request);
    if (url.pathname === TILL) {
      if (res.ok && !res.redirected) await cache.put(TILL, res.clone());
      else if (res.redirected) await cache.delete(TILL);
    }
    return res;
  } catch {
    const saved = await cache.match(TILL);
    if (saved && url.pathname === TILL) return saved;
    return new Response(OFFLINE_PAGE, { headers: { "content-type": "text/html; charset=utf-8" } });
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isStatic(url)) {
    event.respondWith(cacheFirst(request));
    return;
  }
  if (request.mode === "navigate") event.respondWith(page(request, url));
});
