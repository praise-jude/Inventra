// Delivery areas a shop owner sets: a place and what delivery there costs. Shared by the shop page, checkout and settings.
export interface DeliveryZone {
  name: string;
  fee: number;
}

export const MAX_ZONES = 20;
export const PICKUP = "__pickup";

export function parseZones(raw: unknown): DeliveryZone[] {
  if (!Array.isArray(raw)) return [];
  const out: DeliveryZone[] = [];
  for (const z of raw) {
    const name = typeof z?.name === "string" ? z.name.trim().slice(0, 80) : "";
    const fee = Number(z?.fee);
    if (!name || !Number.isFinite(fee) || fee < 0 || fee > 1_000_000) continue;
    if (out.some((o) => o.name.toLowerCase() === name.toLowerCase())) continue;
    out.push({ name, fee: Math.round(fee * 100) / 100 });
    if (out.length >= MAX_ZONES) break;
  }
  return out;
}
