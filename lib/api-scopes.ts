// Split out from lib/api-auth.ts (which is `server-only`) so client
// components — e.g. components/developers/ApiKeysClient.tsx's scope
// checkboxes — can import these plain constants without pulling in a
// server-only module, which breaks the build entirely rather than just
// warning (Next.js throws on any client-reachable import of a
// "server-only" file, even for just a type/const).
//
// Two families: the original core-data scopes (resource:action, served by
// app/api/v1/{products,sales,customers}, Premium-only, live keys only) and
// one scope per API Platform service (the service key itself, served by
// the gateway in lib/api-platform/).
import { SERVICE_KEYS, type ServiceKey } from "@/lib/api-platform/catalog";

export type LegacyApiScope = "products:read" | "products:write" | "sales:read" | "sales:write" | "customers:read";
export type ApiScope = LegacyApiScope | ServiceKey;
export const LEGACY_API_SCOPES: LegacyApiScope[] = ["products:read", "products:write", "sales:read", "sales:write", "customers:read"];
export const ALL_API_SCOPES: ApiScope[] = [...LEGACY_API_SCOPES, ...SERVICE_KEYS];

export function isLegacyScope(scope: string): scope is LegacyApiScope {
  return (LEGACY_API_SCOPES as string[]).includes(scope);
}
