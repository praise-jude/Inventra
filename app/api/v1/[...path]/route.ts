import type { NextRequest } from "next/server";
import { handleGateway } from "@/lib/api-platform/gateway";

// Every API Platform service (/api/v1/{service}/...) is served through the
// gateway in lib/api-platform/. The older static routes alongside this
// folder (products, sales, customers, openapi.json, account) take
// precedence over this catch-all and are unaffected.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Params = { params: Promise<{ path: string[] }> };

async function handle(req: NextRequest, { params }: Params) {
  const { path } = await params;
  return handleGateway(req, path);
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
