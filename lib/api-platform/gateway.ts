import "server-only";
import crypto from "node:crypto";
import { NextResponse, after, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { hashApiKey } from "@/lib/api-auth";
import { SANDBOX_LIMITS, WALLET_PRICES, apiPlanByKey, type ApiEnvironment, type ApiPlan, type WalletPriceKey } from "@/lib/api-platform/plans";
import { serviceByKey, type ServiceKey } from "@/lib/api-platform/catalog";
import { ApiError, badRequest, isResponse, type ApiContext, type HttpMethod, type RouteDef } from "@/lib/api-platform/types";
import { SERVICE_MODULES } from "@/lib/api-platform/registry";
import { round2 } from "@/lib/api-platform/validate";
import { getDisabledFlags } from "@/lib/feature-flags-server";

const MAX_BODY_BYTES = 12 * 1024 * 1024;

interface CompiledRoute {
  route: RouteDef;
  regex: RegExp;
  names: string[];
}

const compiled = new Map<ServiceKey, CompiledRoute[]>();
for (const mod of SERVICE_MODULES) {
  compiled.set(
    mod.key,
    mod.routes.map((route) => {
      const names: string[] = [];
      const pattern = route.path
        .split("/")
        .map((seg) => {
          if (seg.startsWith(":")) {
            names.push(seg.slice(1));
            return "([^/]+)";
          }
          if (seg.startsWith("*")) {
            names.push(seg.slice(1));
            return "(.+)";
          }
          return seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        })
        .join("/");
      return { route, names, regex: new RegExp(`^${pattern || ""}/?$`) };
    }),
  );
}

export function matchRoute(service: ServiceKey, method: string, subPath: string) {
  const routes = compiled.get(service) ?? [];
  let pathMatched = false;
  for (const c of routes) {
    const m = c.regex.exec(subPath);
    if (!m) continue;
    pathMatched = true;
    if (c.route.method !== method) continue;
    const params: Record<string, string> = {};
    c.names.forEach((n, i) => (params[n] = m[i + 1]));
    return { route: c.route, params };
  }
  return { route: null, params: {}, pathMatched };
}

function envelope(status: number, body: unknown, headers: Record<string, string>) {
  return NextResponse.json(body, { status, headers });
}

function errorBody(err: ApiError, requestId: string, environment?: ApiEnvironment) {
  return {
    error: { code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) },
    meta: { requestId, ...(environment ? { environment } : {}) },
  };
}

interface KeyRow {
  id: string;
  org_id: string;
  scopes: string[] | null;
  revoked_at: string | null;
  environment: ApiEnvironment | null;
}

interface AccountRow {
  plan_key: string;
  status: string;
  current_period_end: string | null;
  suspended_at: string | null;
  suspended_reason: string | null;
}

// A paid plan only counts while its period is current; anything lapsed or
// past due falls back to Free limits until renewed.
export function effectivePlan(account: AccountRow | null): ApiPlan {
  if (!account || account.plan_key === "free") return apiPlanByKey("free");
  const current = account.current_period_end && new Date(account.current_period_end).getTime() > Date.now();
  if (account.status === "active" && current) return apiPlanByKey(account.plan_key);
  return apiPlanByKey("free");
}

export async function handleGateway(req: NextRequest, segments: string[]): Promise<Response> {
  const started = Date.now();
  const requestId = `req_${crypto.randomBytes(10).toString("hex")}`;
  const baseHeaders: Record<string, string> = { "X-Request-Id": requestId };
  const method = req.method.toUpperCase() as HttpMethod;

  const [serviceKey, ...rest] = segments;
  const service = serviceKey ? serviceByKey(serviceKey) : undefined;
  if (!service) {
    return envelope(404, errorBody(new ApiError(404, "unknown_service", `Unknown API '${serviceKey ?? ""}'. See /api/v1/openapi.json for available APIs.`), requestId), baseHeaders);
  }
  // Next has already URL-decoded each catch-all segment.
  const subPath = rest.length ? `/${rest.join("/")}` : "/";
  const { route, params, pathMatched } = matchRoute(service.key, method, subPath);
  if (!route) {
    const err = pathMatched
      ? new ApiError(405, "method_not_allowed", `${method} is not supported on this endpoint.`)
      : new ApiError(404, "unknown_endpoint", `No ${service.name} endpoint matches ${method} ${subPath}.`);
    return envelope(err.status, errorBody(err, requestId), baseHeaders);
  }

  // --- Admin feature switches (/admin/features) ---
  const disabled = await getDisabledFlags();
  if (disabled.has("api_platform") || disabled.has(`api_${service.key}`)) {
    return envelope(
      503,
      errorBody(new ApiError(503, "service_unavailable", `The ${service.name} API is temporarily unavailable. Please try again later.`), requestId),
      { ...baseHeaders, "Retry-After": "300" },
    );
  }

  // --- Authenticate ---
  const authHeader = req.headers.get("authorization");
  const rawKey = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : req.headers.get("x-api-key");
  if (!rawKey) {
    return envelope(401, errorBody(new ApiError(401, "missing_api_key", "Send your API key as 'Authorization: Bearer <key>'."), requestId), baseHeaders);
  }

  const admin = createAdminClient();
  const { data: key } = await admin
    .from("api_keys")
    .select("id, org_id, scopes, revoked_at, environment")
    .eq("key_hash", hashApiKey(rawKey))
    .maybeSingle<KeyRow>();
  if (!key || key.revoked_at) {
    return envelope(401, errorBody(new ApiError(401, "invalid_api_key", "Invalid or revoked API key."), requestId), baseHeaders);
  }
  const environment: ApiEnvironment = key.environment === "test" ? "test" : "live";
  baseHeaders["X-Inventra-Environment"] = environment;

  if (!(key.scopes ?? []).includes(service.key)) {
    return envelope(
      403,
      errorBody(new ApiError(403, "missing_scope", `This key isn't enabled for the ${service.name} API. Add the '${service.key}' scope in Developers > API keys.`), requestId, environment),
      baseHeaders,
    );
  }

  const { data: account } = await admin
    .from("api_accounts")
    .select("plan_key, status, current_period_end, suspended_at, suspended_reason")
    .eq("org_id", key.org_id)
    .maybeSingle<AccountRow>();
  if (account?.suspended_at) {
    return envelope(
      403,
      errorBody(new ApiError(403, "account_suspended", `API access for this account is suspended${account.suspended_reason ? `: ${account.suspended_reason}` : ""}. Contact support.`), requestId, environment),
      baseHeaders,
    );
  }

  const plan = effectivePlan(account ?? null);
  const limits =
    environment === "test"
      ? { monthlyCalls: SANDBOX_LIMITS.monthlyCalls, ratePerMinute: SANDBOX_LIMITS.ratePerMinute }
      : { monthlyCalls: plan.monthlyCalls, ratePerMinute: plan.ratePerMinute };

  // --- Rate limit + quota + log (atomic) ---
  const { data: meterRows, error: meterError } = await admin.rpc("api_gateway_meter", {
    p_api_key_id: key.id,
    p_org_id: key.org_id,
    p_environment: environment,
    p_service: service.key,
    p_method: method,
    p_path: new URL(req.url).pathname,
    p_window_seconds: 60,
    p_max_requests: limits.ratePerMinute,
    p_monthly_quota: limits.monthlyCalls,
  });
  const meter = (meterRows as { result: string; request_id: string | null; used: number }[] | null)?.[0];
  if (meterError || !meter) {
    console.error("[Inventra] api_gateway_meter failed:", meterError);
    return envelope(500, errorBody(new ApiError(500, "internal_error", "Could not process the request. Please retry."), requestId, environment), baseHeaders);
  }
  baseHeaders["X-RateLimit-Limit"] = String(limits.ratePerMinute);
  baseHeaders["X-Quota-Limit"] = String(limits.monthlyCalls);
  baseHeaders["X-Quota-Used"] = String(meter.used);
  if (meter.result === "rate_limited") {
    return envelope(
      429,
      errorBody(new ApiError(429, "rate_limited", `Rate limit of ${limits.ratePerMinute} requests/minute exceeded. Retry shortly.`), requestId, environment),
      { ...baseHeaders, "Retry-After": "30" },
    );
  }
  if (meter.result === "quota_exceeded") {
    const message =
      environment === "test"
        ? `Sandbox quota of ${limits.monthlyCalls.toLocaleString()} calls this month reached.`
        : `Your ${plan.name} plan's ${limits.monthlyCalls.toLocaleString()} calls for this month are used up. Upgrade in Developers > Billing to continue.`;
    return envelope(402, errorBody(new ApiError(402, "quota_exceeded", message), requestId, environment), baseHeaders);
  }

  // PostgREST builders only execute when awaited, so fire-and-forget
  // writes go through after() — runs once the response has been sent.
  after(async () => {
    await admin.from("api_keys").update({ last_used_at: new Date().toISOString() }).eq("id", key.id);
  });

  // --- Run the handler ---
  let bodyCache: Record<string, unknown> | null = null;
  let charged = 0;
  const ctx: ApiContext = {
    req,
    admin,
    orgId: key.org_id,
    apiKeyId: key.id,
    requestId,
    environment,
    sandbox: environment === "test",
    plan,
    params,
    query: new URL(req.url).searchParams,
    async json<T>() {
      if (bodyCache) return bodyCache as T;
      const len = Number(req.headers.get("content-length") ?? 0);
      if (len > MAX_BODY_BYTES) throw new ApiError(413, "payload_too_large", "Request body is larger than 12 MB.");
      const text = await req.text();
      if (!text.trim()) {
        bodyCache = {};
        return bodyCache as T;
      }
      try {
        const parsed = JSON.parse(text);
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error();
        bodyCache = parsed as Record<string, unknown>;
      } catch {
        throw badRequest("Request body must be a JSON object.");
      }
      return bodyCache as T;
    },
    async charge(price: WalletPriceKey | number, quantity: number, description: string) {
      const unit = typeof price === "number" ? price : WALLET_PRICES[price];
      const amount = round2(unit * quantity);
      if (ctx.sandbox || amount <= 0) return 0;
      const { data: balance, error } = await admin.rpc("api_wallet_debit", {
        p_org_id: key.org_id,
        p_amount: amount,
        p_service: service.key,
        p_description: description,
        p_reference: `${requestId}:${charged}`,
      });
      if (error) throw new ApiError(500, "billing_error", "Could not charge your wallet. Please retry.");
      if (balance === null) {
        throw new ApiError(402, "insufficient_balance", `This request costs ₦${amount.toLocaleString()} but your wallet balance is too low. Top up in Developers > Billing.`, { required: amount });
      }
      charged += amount;
      return amount;
    },
    async refund(amount: number, description: string) {
      if (ctx.sandbox || amount <= 0) return;
      const { error } = await admin.rpc("api_wallet_credit", {
        p_org_id: key.org_id,
        p_amount: amount,
        p_kind: "refund",
        p_description: description,
        p_reference: `${requestId}:refund:${Date.now()}`,
      });
      if (error) console.error("[Inventra] wallet refund failed:", requestId, error);
      else charged -= amount;
    },
  };

  let response: Response;
  try {
    const result = await route.handler(ctx);
    if (isResponse(result)) {
      response = result;
      for (const [k, v] of Object.entries(baseHeaders)) response.headers.set(k, v);
    } else {
      const status = method === "POST" && route.summary.toLowerCase().startsWith("create") ? 201 : 200;
      response = envelope(
        status,
        { data: result ?? null, meta: { requestId, environment, ...(charged > 0 ? { charged } : {}) } },
        baseHeaders,
      );
    }
  } catch (err) {
    if (err instanceof ApiError) {
      response = envelope(err.status, errorBody(err, requestId, environment), baseHeaders);
    } else {
      console.error(`[Inventra] API ${service.key} ${method} ${subPath} failed:`, requestId, err);
      response = envelope(500, errorBody(new ApiError(500, "internal_error", "Something went wrong on our side. The request ID helps support trace it."), requestId, environment), baseHeaders);
    }
  }

  if (meter.request_id) {
    const requestRowId = meter.request_id;
    const status = response.status;
    const latency = Date.now() - started;
    after(async () => {
      await admin.from("api_key_requests").update({ status_code: status, latency_ms: latency }).eq("id", requestRowId);
    });
  }
  return response;
}
