import "server-only";
import { ApiError, validationError, type ApiContext, type ServiceModule } from "@/lib/api-platform/types";
import { WALLET_PRICES } from "@/lib/api-platform/plans";
import { num, obj, oneOf, reqStr, round2 } from "@/lib/api-platform/validate";
import { connectionFor, connectionRoutes } from "@/lib/api-platform/connections";
import { googleGeocode, googlePlaces, googleRoute, type LatLng } from "@/lib/api-platform/providers/connected";

// Results are not cached: Google's terms restrict storing them, and these
// calls run on the customer's own key.

const SANDBOX_PLACES: { name: string; lat: number; lng: number }[] = [
  { name: "Ikeja, Lagos", lat: 6.6018, lng: 3.3515 },
  { name: "Lekki, Lagos", lat: 6.4698, lng: 3.5852 },
  { name: "Lagos", lat: 6.5244, lng: 3.3792 },
  { name: "Abuja", lat: 9.0765, lng: 7.3986 },
  { name: "Port Harcourt", lat: 4.8156, lng: 7.0498 },
  { name: "Kano", lat: 12.0022, lng: 8.592 },
  { name: "Ibadan", lat: 7.3775, lng: 3.947 },
  { name: "Enugu", lat: 6.5244, lng: 7.5086 },
  { name: "Benin City", lat: 6.335, lng: 5.6037 },
  { name: "Kaduna", lat: 10.5105, lng: 7.4165 },
  { name: "Jos", lat: 9.8965, lng: 8.8583 },
  { name: "Abeokuta", lat: 7.1475, lng: 3.3619 },
];

export function sandboxPlace(text: string) {
  const q = text.toLowerCase();
  return SANDBOX_PLACES.find((p) => q.includes(p.name.split(",")[0].toLowerCase())) ?? null;
}

// Great-circle distance, stretched by 1.3 as a rough allowance for roads.
export function estimateRoute(a: LatLng, b: LatLng) {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  const km = 2 * 6371 * Math.asin(Math.sqrt(h)) * 1.3;
  return { distanceKm: round2(km), durationMinutes: Math.round((km / 45) * 60) };
}

function readStop(body: Record<string, unknown>, field: string): string | LatLng {
  const raw = body[field];
  if (typeof raw === "string") return reqStr(body, field, { max: 300 });
  const point = obj(body, field, { required: true });
  return { lat: num(point, "lat", { required: true, min: -90, max: 90 })!, lng: num(point, "lng", { required: true, min: -180, max: 180 })! };
}

function sandboxStop(stop: string | LatLng): LatLng {
  if (typeof stop !== "string") return stop;
  const place = sandboxPlace(stop);
  if (!place) throw validationError(`Sandbox doesn't know '${stop}'. Use a major city such as Lagos, Abuja, Ikeja or Kano.`);
  return place;
}

async function keyed<T>(ctx: ApiContext, description: string, call: (apiKey: string) => Promise<T>): Promise<{ result: T; cost: number }> {
  const { apiKey } = await connectionFor(ctx, "google_maps", "Google Maps");
  const cost = await ctx.charge("maps_request", 1, description);
  try {
    return { result: await call(apiKey), cost };
  } catch (err) {
    await ctx.refund(cost, `${description} failed — refunded`);
    if (err instanceof ApiError) throw err;
    throw new ApiError(502, "upstream_error", "Google Maps did not respond. You have not been charged.");
  }
}

export const mapsService: ServiceModule = {
  key: "maps",
  routes: [
    ...connectionRoutes({
      provider: "google_maps",
      label: "Google Maps",
      body: { apiKey: "AIza…" },
      read(body) {
        const apiKey = reqStr(body, "apiKey", { min: 20, max: 200 });
        return { credentials: { apiKey }, hint: `Key ending ${apiKey.slice(-4)}` };
      },
    }),
    {
      method: "POST",
      path: "/geocode",
      summary: "Turn an address into coordinates",
      cost: `₦${WALLET_PRICES.maps_request}`,
      body: { address: "12 Allen Avenue, Ikeja, Lagos" },
      async handler(ctx) {
        const body = await ctx.json();
        const address = reqStr(body, "address", { max: 300 });
        if (ctx.sandbox) {
          const place = sandboxPlace(address);
          return place ? { found: true, formattedAddress: `${place.name}, Nigeria`, location: { lat: place.lat, lng: place.lng }, sandbox: true, cost: 0 } : { found: false, sandbox: true, cost: 0 };
        }
        const { result, cost } = await keyed(ctx, "Geocode", (key) => googleGeocode(key, address));
        return result ? { found: true, ...result, cost } : { found: false, cost };
      },
    },
    {
      method: "POST",
      path: "/distance",
      summary: "Get travel distance and time between two places",
      description: "Each place can be an address or { lat, lng }. Good for delivery pricing. Sandbox results are estimates.",
      cost: `₦${WALLET_PRICES.maps_request}`,
      body: { origin: "Ikeja, Lagos", destination: "Lekki, Lagos", mode: "DRIVE" },
      async handler(ctx) {
        const body = await ctx.json();
        const origin = readStop(body, "origin");
        const destination = readStop(body, "destination");
        const mode = oneOf(body, "mode", ["DRIVE", "TWO_WHEELER", "WALK"] as const, "DRIVE");
        if (ctx.sandbox) return { found: true, ...estimateRoute(sandboxStop(origin), sandboxStop(destination)), mode, sandbox: true, cost: 0 };
        const { result, cost } = await keyed(ctx, "Distance", (key) => googleRoute(key, origin, destination, mode));
        return result ? { found: true, ...result, mode, cost } : { found: false, mode, cost };
      },
    },
    {
      method: "POST",
      path: "/places/search",
      summary: "Search for places and businesses",
      cost: `₦${WALLET_PRICES.maps_request}`,
      body: { query: "pharmacy in Ikeja", limit: 5 },
      async handler(ctx) {
        const body = await ctx.json();
        const query = reqStr(body, "query", { max: 200 });
        const limit = num(body, "limit", { min: 1, max: 20, int: true }) ?? 5;
        if (ctx.sandbox) {
          const place = sandboxPlace(query) ?? SANDBOX_PLACES[0];
          return { items: [{ placeId: "sandbox_place_1", name: `Sample Pharmacy, ${place.name}`, address: `1 Market Road, ${place.name}, Nigeria`, location: { lat: place.lat, lng: place.lng } }].slice(0, limit), sandbox: true, cost: 0 };
        }
        const { result, cost } = await keyed(ctx, "Place search", (key) => googlePlaces(key, query, limit));
        return { items: result, cost };
      },
    },
  ],
};
