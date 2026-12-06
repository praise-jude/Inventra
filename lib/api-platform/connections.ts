import "server-only";
import crypto from "node:crypto";
import { ApiError, validationError, type ApiContext, type RouteDef } from "@/lib/api-platform/types";

// Accounts a customer connects themselves. Google Maps, Cloudinary, Meta and
// Firebase each tie usage to the account holder, so these APIs run on the
// customer's own account and Inventra charges a small fee per call on top.
// Credentials are encrypted here and never leave through the API.

export type ConnectionProvider = "whatsapp" | "firebase" | "google_maps" | "cloudinary";

function encryptionKey(): Buffer {
  const secret = process.env.API_CONNECTIONS_KEY;
  if (!secret) throw new ApiError(503, "provider_not_configured", "Connected accounts are not available yet. Contact support.");
  return crypto.createHash("sha256").update(secret).digest();
}

export function sealCredentials(value: Record<string, string>): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(".");
}

export function openCredentials(sealed: string): Record<string, string> {
  const [, iv, tag, data] = sealed.split(".");
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8"));
}

export async function connectionFor(ctx: ApiContext, provider: ConnectionProvider, label: string): Promise<Record<string, string>> {
  const { data } = await ctx.admin.from("api_connections").select("credentials").eq("org_id", ctx.orgId).eq("provider", provider).maybeSingle();
  if (!data) throw new ApiError(409, "account_not_connected", `Connect your ${label} account first with PUT /connection.`);
  return openCredentials(data.credentials);
}

interface ConnectionOptions {
  provider: ConnectionProvider;
  label: string;
  body: Record<string, unknown>;
  // Validates the request, returning the secrets to store and a safe label
  // (never a secret) that identifies the account in GET /connection.
  read(body: Record<string, unknown>): { credentials: Record<string, string>; hint: string };
}

// Sandbox calls are simulated, so a sandbox connection is checked but kept
// nowhere: test keys never touch a customer's real account.
export function connectionRoutes({ provider, label, body, read }: ConnectionOptions): RouteDef[] {
  return [
    {
      method: "PUT",
      path: "/connection",
      summary: `Connect your ${label} account`,
      description: "Your credentials are encrypted and can't be read back. Calling this again replaces them. In sandbox they are checked but not saved.",
      body,
      async handler(ctx) {
        const { credentials, hint } = read(await ctx.json());
        if (ctx.sandbox) return { connected: true, hint, sandbox: true };
        const { error } = await ctx.admin
          .from("api_connections")
          .upsert({ org_id: ctx.orgId, provider, credentials: sealCredentials(credentials), hint, updated_at: new Date().toISOString() }, { onConflict: "org_id,provider" });
        if (error) throw error;
        return { connected: true, hint };
      },
    },
    {
      method: "GET",
      path: "/connection",
      summary: `Check your ${label} connection`,
      async handler(ctx) {
        if (ctx.sandbox) return { connected: true, hint: "sandbox", sandbox: true };
        const { data } = await ctx.admin.from("api_connections").select("hint, updated_at").eq("org_id", ctx.orgId).eq("provider", provider).maybeSingle();
        return { connected: !!data, hint: data?.hint ?? null, updatedAt: data?.updated_at ?? null };
      },
    },
    {
      method: "DELETE",
      path: "/connection",
      summary: `Disconnect your ${label} account`,
      async handler(ctx) {
        if (ctx.sandbox) return { connected: false, sandbox: true };
        const { error } = await ctx.admin.from("api_connections").delete().eq("org_id", ctx.orgId).eq("provider", provider);
        if (error) throw error;
        return { connected: false };
      },
    },
  ];
}

export function requireConsent(body: Record<string, unknown>) {
  if (body.consent !== true) throw validationError("'consent' must be true: confirm the person agreed to this check.");
}
