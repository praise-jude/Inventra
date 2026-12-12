"use client";

import { useEffect } from "react";

// Installs public/sw.js, which lets the till open with no network.
// Production only: in development it would keep serving stale code.
export function RegisterServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
  }, []);
  return null;
}
