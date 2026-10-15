import "server-only";
import type { ServiceKey } from "@/lib/api-platform/catalog";

// Which APIs can take live traffic right now — the marketing page shows
// "Early access" for the rest, so we never advertise something a customer
// can't actually use yet. Mirrors each provider adapter's own config check.
export function liveAvailability(): Partial<Record<ServiceKey, boolean>> {
  return {
    payments: !!process.env.PAYSTACK_SECRET_KEY,
    notifications: !!process.env.TERMII_API_KEY,
    identity: !!(process.env.DOJAH_APP_ID && process.env.DOJAH_SECRET_KEY),
    shipping: !!process.env.SHIPBUBBLE_API_KEY,
  };
}

export function isLive(key: ServiceKey): boolean {
  const flag = liveAvailability()[key];
  return flag === undefined ? true : flag;
}
