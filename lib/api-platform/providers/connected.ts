import "server-only";
import crypto from "node:crypto";
import { upstreamError } from "@/lib/api-platform/types";

// Clients for accounts customers connect themselves: WhatsApp Cloud API,
// Firebase Cloud Messaging, Google Maps Platform and Cloudinary. Each call
// runs on the customer's own credentials (lib/api-platform/connections.ts).

const WHATSAPP_GRAPH_URL = "https://graph.facebook.com/v23.0";

export async function sendWhatsapp(creds: Record<string, string>, payload: Record<string, unknown>) {
  const res = await fetch(`${WHATSAPP_GRAPH_URL}/${encodeURIComponent(creds.phoneNumberId)}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${creds.accessToken}` },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", ...payload }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw upstreamError(body?.error?.error_data?.details ?? body?.error?.message ?? `WhatsApp error (${res.status}).`, { provider: "whatsapp", status: res.status, code: body?.error?.code });
  return { messageId: (body?.messages?.[0]?.id as string | undefined) ?? null };
}

function base64Url(value: string | Buffer) {
  return Buffer.from(value).toString("base64url");
}

async function firebaseAccessToken(account: Record<string, string>) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: account.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 };
  const unsigned = `${base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${base64Url(JSON.stringify(claims))}`;
  const signature = crypto.createSign("RSA-SHA256").update(unsigned).sign(account.private_key);
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${base64Url(signature)}` }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.access_token) throw upstreamError("Firebase rejected your service account. Reconnect it with PUT /connection.", { provider: "firebase", status: res.status });
  return body.access_token as string;
}

export async function sendPush(creds: Record<string, string>, tokens: string[], message: { title: string; body: string; data?: Record<string, string> }) {
  const account = JSON.parse(creds.serviceAccount) as Record<string, string>;
  const accessToken = await firebaseAccessToken(account);
  return Promise.all(
    tokens.map(async (token) => {
      const res = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ message: { token, notification: { title: message.title, body: message.body }, ...(message.data ? { data: message.data } : {}) } }),
        signal: AbortSignal.timeout(15_000),
      });
      const body = await res.json().catch(() => null);
      const unregistered = res.status === 404 || (body?.error?.details ?? []).some((d: { errorCode?: string }) => d.errorCode === "UNREGISTERED");
      return { token, ok: res.ok, messageId: (body?.name as string | undefined) ?? null, unregistered, error: res.ok ? null : (body?.error?.message ?? `Firebase error (${res.status}).`) };
    }),
  );
}

export interface LatLng {
  lat: number;
  lng: number;
}

export async function googleGeocode(apiKey: string, address: string) {
  const qs = new URLSearchParams({ address, key: apiKey, region: "ng" });
  const res = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?${qs}`, { signal: AbortSignal.timeout(15_000) });
  const body = await res.json().catch(() => null);
  if (body?.status === "ZERO_RESULTS") return null;
  if (!res.ok || body?.status !== "OK") throw upstreamError(body?.error_message ?? `Google Maps error (${body?.status ?? res.status}).`, { provider: "google_maps", status: res.status });
  const top = body.results[0];
  return { formattedAddress: top.formatted_address as string, location: top.geometry.location as LatLng, placeId: top.place_id as string };
}

function routeStop(stop: string | LatLng) {
  return typeof stop === "string" ? { address: stop } : { location: { latLng: { latitude: stop.lat, longitude: stop.lng } } };
}

export async function googleRoute(apiKey: string, origin: string | LatLng, destination: string | LatLng, mode: string) {
  const res = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": "routes.distanceMeters,routes.duration" },
    body: JSON.stringify({ origin: routeStop(origin), destination: routeStop(destination), travelMode: mode }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw upstreamError(body?.error?.message ?? `Google Maps error (${res.status}).`, { provider: "google_maps", status: res.status });
  const route = body?.routes?.[0];
  if (!route) return null;
  return { distanceKm: Math.round((route.distanceMeters ?? 0) / 100) / 10, durationMinutes: Math.round(parseInt(route.duration ?? "0", 10) / 60) };
}

export async function googlePlaces(apiKey: string, query: string, limit: number) {
  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": "places.id,places.displayName,places.formattedAddress,places.location" },
    body: JSON.stringify({ textQuery: query, pageSize: limit, regionCode: "NG" }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw upstreamError(body?.error?.message ?? `Google Maps error (${res.status}).`, { provider: "google_maps", status: res.status });
  return ((body?.places ?? []) as Record<string, any>[]).map((p) => ({
    placeId: p.id as string,
    name: p.displayName?.text ?? null,
    address: p.formattedAddress ?? null,
    location: p.location ? { lat: p.location.latitude, lng: p.location.longitude } : null,
  }));
}

function cloudinaryAuth(creds: Record<string, string>) {
  return `Basic ${Buffer.from(`${creds.apiKey}:${creds.apiSecret}`).toString("base64")}`;
}

export async function cloudinaryUpload(creds: Record<string, string>, input: { file: string; folder?: string; publicId?: string }) {
  const form = new URLSearchParams({ file: input.file });
  if (input.folder) form.set("folder", input.folder);
  if (input.publicId) form.set("public_id", input.publicId);
  const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(creds.cloudName)}/image/upload`, {
    method: "POST",
    headers: { Authorization: cloudinaryAuth(creds) },
    body: form,
    signal: AbortSignal.timeout(45_000),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw upstreamError(body?.error?.message ?? `Cloudinary error (${res.status}).`, { provider: "cloudinary", status: res.status });
  return { publicId: body.public_id as string, url: body.secure_url as string, width: body.width as number, height: body.height as number, format: body.format as string, bytes: body.bytes as number };
}

export async function cloudinaryDelete(creds: Record<string, string>, publicId: string) {
  const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(creds.cloudName)}/image/destroy`, {
    method: "POST",
    headers: { Authorization: cloudinaryAuth(creds) },
    body: new URLSearchParams({ public_id: publicId }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw upstreamError(body?.error?.message ?? `Cloudinary error (${res.status}).`, { provider: "cloudinary", status: res.status });
  return { deleted: body?.result === "ok" };
}
