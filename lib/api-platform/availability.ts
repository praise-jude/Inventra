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
    bills: !!(process.env.VTPASS_API_KEY && process.env.VTPASS_PUBLIC_KEY && process.env.VTPASS_SECRET_KEY),
    ai: !!process.env.OPENAI_API_KEY,
    fx: !!process.env.EXCHANGE_RATE_API_KEY,
    // Customers connect their own accounts; we only need to store them safely.
    whatsapp: !!process.env.API_CONNECTIONS_KEY,
    push: !!process.env.API_CONNECTIONS_KEY,
    maps: !!process.env.API_CONNECTIONS_KEY,
    media: !!process.env.API_CONNECTIONS_KEY,
  };
}

export function isLive(key: ServiceKey): boolean {
  const flag = liveAvailability()[key];
  return flag === undefined ? true : flag;
}
