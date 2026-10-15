"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

// Sends one page-view beacon per route change to /api/track (first-party
// analytics for the platform admin center). The visitor ID is a random
// value in localStorage — no cookies, no IP stored, nothing shared with
// third parties. Disclosed in /privacy.

function randomId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
}

function stored(storage: Storage, key: string) {
  try {
    let v = storage.getItem(key);
    if (!v) {
      v = randomId();
      storage.setItem(key, v);
    }
    return v;
  } catch {
    return randomId();
  }
}

export function SiteTracker() {
  const pathname = usePathname();

  useEffect(() => {
    if (!pathname || pathname.startsWith("/api")) return;
    if (navigator.doNotTrack === "1") return;
    const params = new URLSearchParams(window.location.search);
    const payload = JSON.stringify({
      visitorId: stored(localStorage, "inv_vid"),
      sessionId: stored(sessionStorage, "inv_sid"),
      path: pathname,
      referrer: document.referrer || null,
      utmSource: params.get("utm_source"),
      utmMedium: params.get("utm_medium"),
      utmCampaign: params.get("utm_campaign"),
    });
    const sent = navigator.sendBeacon?.("/api/track", new Blob([payload], { type: "application/json" }));
    if (!sent) void fetch("/api/track", { method: "POST", body: payload, headers: { "Content-Type": "application/json" }, keepalive: true }).catch(() => {});
  }, [pathname]);

  return null;
}
