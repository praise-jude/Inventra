"use client";

import { useEffect } from "react";

// Must match the cache names in public/sw.js.
const PAGE_CACHE = "inv-pages-v1";
const STATIC_CACHE = "inv-static-v1";
const TILL = "/sales/new";
const WARM_KEY = "inv_till_saved_at";
const WARM_EVERY_MS = 10 * 60 * 1000;

// Saves the till page and every file it needs on this device, from whatever
// page the user is on, so the till opens with no network even if they
// never opened it while online. The offline helper (sw.js) only stores
// what passes through it, and it isn't active on the very first visit, so
// relying on it alone left phones with nothing saved. Runs at most every
// 10 minutes per signed-in person (a new person on the same device gets
// their own copy at once), which also picks up new code after an update.
async function saveTillForOffline(userId: string) {
  if (!navigator.onLine || !("caches" in window)) return;
  const key = `${WARM_KEY}:${userId}`;
  const last = Number(localStorage.getItem(key) ?? 0);
  if (Date.now() - last < WARM_EVERY_MS) return;
  const res = await fetch(TILL, { credentials: "same-origin" });
  // Not allowed to sell (redirected away) or not signed in: nothing to save.
  if (!res.ok || res.redirected || !(res.headers.get("content-type") ?? "").includes("text/html")) return;
  const html = await res.clone().text();
  await (await caches.open(PAGE_CACHE)).put(TILL, res);
  const files = [...new Set(html.match(/\/_next\/static\/[^"'\s\\)]+/g) ?? [])];
  const cache = await caches.open(STATIC_CACHE);
  for (const file of files) {
    if (!(await cache.match(file))) await cache.add(file).catch(() => {});
  }
  localStorage.setItem(key, String(Date.now()));
}

// Installs public/sw.js, which lets the till open with no network.
// Production only: in development it would keep serving stale code.
export function RegisterServiceWorker({ userId }: { userId: string }) {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    let cancelled = false;
    navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .then(() => navigator.serviceWorker.ready)
      .then(() => {
        // Let the page finish loading first; this is background work.
        setTimeout(() => {
          if (!cancelled) void saveTillForOffline(userId).catch(() => {});
        }, 3000);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [userId]);
  return null;
}
