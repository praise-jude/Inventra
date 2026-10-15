import "server-only";
import { SERVICES } from "@/lib/api-platform/catalog";
import { SERVICE_MODULES } from "@/lib/api-platform/registry";

// OpenAPI paths for every API Platform service, generated from the same
// route definitions the gateway dispatches on — so the docs can't drift
// from the code. Merged into app/api/v1/openapi.json/route.ts.

function toOpenApiPath(service: string, path: string) {
  const p = path === "/" ? "" : path.replace(/:(\w+)/g, "{$1}").replace(/\*(\w+)/g, "{$1}");
  return `/${service}${p}`;
}

const ERROR_REF = { $ref: "#/components/schemas/PlatformError" };

export function platformOpenApi() {
  const paths: Record<string, Record<string, unknown>> = {};
  const tags = SERVICES.map((s) => ({ name: s.name, description: `${s.description}\n\n**Billing:** ${s.billingNote}.\n\n**Sandbox:** ${s.sandbox}` }));

  for (const mod of SERVICE_MODULES) {
    const info = SERVICES.find((s) => s.key === mod.key)!;
    for (const r of mod.routes) {
      const path = toOpenApiPath(mod.key, r.path);
      const pathParams = [...r.path.matchAll(/[:*](\w+)/g)].map((m) => ({ name: m[1], in: "path", required: true, schema: { type: "string" } }));
      const queryParams = Object.entries(r.query ?? {}).map(([name, description]) => ({ name, in: "query", required: false, description, schema: { type: "string" } }));
      const description = [r.description, r.cost ? `**Cost:** ${r.cost} from your wallet (free in sandbox).` : null].filter(Boolean).join("\n\n");
      paths[path] ??= {};
      paths[path][r.method.toLowerCase()] = {
        tags: [info.name],
        summary: r.summary,
        ...(description ? { description } : {}),
        security: [{ ApiKeyAuth: [mod.key] }],
        parameters: [...pathParams, ...queryParams],
        ...(r.body !== undefined
          ? {
              requestBody: {
                required: true,
                content:
                  typeof r.body === "string"
                    ? { "application/octet-stream": { schema: { type: "string", format: "binary" } } }
                    : { "application/json": { schema: { type: "object" }, example: r.body } },
              },
            }
          : {}),
        responses: {
          "200": {
            description: "Success",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/PlatformEnvelope" },
                ...(r.response !== undefined ? { example: { data: r.response, meta: { requestId: "req_…", environment: "live" } } } : {}),
              },
            },
          },
          "401": { description: "Missing or invalid API key", content: { "application/json": { schema: ERROR_REF } } },
          "402": { description: "Monthly quota used up, or wallet balance too low", content: { "application/json": { schema: ERROR_REF } } },
          "403": { description: "Key lacks this API's scope, or account suspended", content: { "application/json": { schema: ERROR_REF } } },
          "422": { description: "Validation error", content: { "application/json": { schema: ERROR_REF } } },
          "429": { description: "Rate limit exceeded", content: { "application/json": { schema: ERROR_REF } } },
        },
      };
    }
  }

  const schemas = {
    PlatformEnvelope: {
      type: "object",
      properties: {
        data: {},
        meta: {
          type: "object",
          properties: {
            requestId: { type: "string" },
            environment: { type: "string", enum: ["live", "test"] },
            charged: { type: "number", description: "Naira debited from your wallet for this call, if any" },
          },
        },
      },
    },
    PlatformError: {
      type: "object",
      properties: {
        error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" }, details: {} } },
        meta: { type: "object", properties: { requestId: { type: "string" } } },
      },
    },
  };

  return { paths, tags, schemas };
}
