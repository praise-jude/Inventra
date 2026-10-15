import "server-only";
import { upstreamError, validationError } from "@/lib/api-platform/types";
import type { ApiEnvironment } from "@/lib/api-platform/plans";

// Shipbubble — Nigerian shipping aggregator (GIG, DHL, Kwik, Sendbox, …).
// One base URL; the key prefix (sb_sandbox_ / sb_prod_) selects the mode.
// Flow: validate both addresses → fetch_rates (gives request_token +
// couriers) → labels (books the chosen courier, paid from the Shipbubble
// wallet) → labels/list/:ids (tracking).

const BASE_URL = "https://api.shipbubble.com/v1";

export function shipbubbleKey(env: ApiEnvironment): string | null {
  return (env === "live" ? process.env.SHIPBUBBLE_API_KEY : process.env.SHIPBUBBLE_SANDBOX_API_KEY) || null;
}

async function call<T>(key: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...init?.headers },
    signal: AbortSignal.timeout(45_000),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || body?.status === "failed" || body?.status === "error") {
    const message = body?.message ?? `Shipping provider error (${res.status}).`;
    if (res.status === 400 || res.status === 422) throw validationError(message, body?.errors);
    throw upstreamError(message, { provider: "shipbubble", status: res.status });
  }
  return body.data as T;
}

export interface Party {
  name: string;
  email: string;
  phone: string;
  address: string;
}

export async function validateAddress(key: string, p: Party): Promise<number> {
  const data = await call<{ address_code: number }>(key, "/shipping/address/validate", { method: "POST", body: JSON.stringify(p) });
  return data.address_code;
}

let categoryCache: { at: number; list: { category_id: number; category: string }[] } | null = null;
export async function packageCategories(key: string) {
  if (categoryCache && Date.now() - categoryCache.at < 24 * 3_600_000) return categoryCache.list;
  const list = await call<{ category_id: number; category: string }[]>(key, "/shipping/labels/categories");
  categoryCache = { at: Date.now(), list };
  return list;
}

export interface CourierRate {
  courier_id: string;
  courier_name: string;
  service_code: string;
  total: number;
  rate_card_amount: number;
  delivery_eta: string;
  pickup_eta?: string;
  service_type?: string;
  is_cod_available?: boolean;
  tracking_level?: number;
}

export async function fetchRates(
  key: string,
  input: {
    senderCode: number;
    receiverCode: number;
    pickupDate: string;
    categoryId: number;
    items: { name: string; description: string; unit_weight: number; unit_amount: number; quantity: number }[];
    dimension: { length: number; width: number; height: number };
    serviceType?: "pickup" | "dropoff";
  },
) {
  return call<{ request_token: string; couriers: CourierRate[]; cheapest_courier?: CourierRate; fastest_courier?: CourierRate }>(key, "/shipping/fetch_rates", {
    method: "POST",
    body: JSON.stringify({
      sender_address_code: input.senderCode,
      reciever_address_code: input.receiverCode,
      pickup_date: input.pickupDate,
      category_id: input.categoryId,
      package_items: input.items,
      package_dimension: input.dimension,
      ...(input.serviceType ? { service_type: input.serviceType } : {}),
    }),
  });
}

export async function createLabel(key: string, input: { requestToken: string; serviceCode: string; courierId: string }) {
  return call<{ order_id: string; status: string; tracking_url: string; courier: { name: string; phone?: string }; payment: { shipping_fee: number; currency: string } }>(
    key,
    "/shipping/labels",
    { method: "POST", body: JSON.stringify({ request_token: input.requestToken, service_code: input.serviceCode, courier_id: input.courierId }) },
  );
}

export async function trackShipments(key: string, orderIds: string[]) {
  return call<{ results: { order_id: string; status: string; tracking_url: string; courier: { name: string; tracking_code?: string; tracking_message?: string }; package_status: { status: string; datetime: string }[] }[] }>(
    key,
    `/shipping/labels/list/${orderIds.map(encodeURIComponent).join(",")}`,
  );
}
