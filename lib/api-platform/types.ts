import type { NextRequest } from "next/server";
import type { createAdminClient } from "@/lib/supabase/admin";
import type { ApiEnvironment, ApiPlan, WalletPriceKey } from "@/lib/api-platform/plans";
import type { ServiceKey } from "@/lib/api-platform/catalog";

export type AdminClient = ReturnType<typeof createAdminClient>;
export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

// Thrown anywhere inside a service handler; the gateway turns it into the
// standard error envelope { error: { code, message, details } }.
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const badRequest = (message: string, details?: unknown) => new ApiError(400, "invalid_request", message, details);
export const validationError = (message: string, details?: unknown) => new ApiError(422, "validation_error", message, details);
export const notFound = (what = "Resource") => new ApiError(404, "not_found", `${what} not found.`);
export const conflict = (message: string) => new ApiError(409, "conflict", message);
export const upstreamError = (message: string, details?: unknown) => new ApiError(502, "upstream_error", message, details);
export const notConfigured = (provider: string) =>
  new ApiError(503, "provider_not_configured", `${provider} is not configured for live traffic yet. Use a test key, or contact support.`);

export interface ApiContext {
  req: NextRequest;
  admin: AdminClient;
  orgId: string;
  apiKeyId: string;
  requestId: string;
  environment: ApiEnvironment;
  sandbox: boolean;
  plan: ApiPlan;
  params: Record<string, string>;
  query: URLSearchParams;
  json<T = Record<string, unknown>>(): Promise<T>;
  // Debits the org's prepaid wallet (no-op in sandbox). Throws 402 when the
  // balance is too low. Call it *before* the upstream provider call; use
  // refund() if that call then fails.
  charge(price: WalletPriceKey | number, quantity: number, description: string): Promise<number>;
  refund(amount: number, description: string): Promise<void>;
}

export interface RouteDoc {
  summary: string;
  description?: string;
  query?: Record<string, string>;
  body?: unknown;
  response?: unknown;
  cost?: string;
}

export interface RouteDef extends RouteDoc {
  method: HttpMethod;
  // Relative to the service root, e.g. "/members/:id" or "/objects/*key".
  path: string;
  handler(ctx: ApiContext): Promise<unknown>;
}

export interface ServiceModule {
  key: ServiceKey;
  routes: RouteDef[];
}

// Handlers may return a Response directly (images, CSV feeds); anything
// else is wrapped in { data, meta }.
export function isResponse(value: unknown): value is Response {
  return value instanceof Response;
}
