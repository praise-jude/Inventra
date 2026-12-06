import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

// Used by the server's auto-repair doctor (scripts/server/inventra-doctor.mjs)
// to tell "the website is up but can't reach the database" apart from
// "everything works". Reveals nothing beyond ok/down and a timing.
export async function GET() {
  const started = Date.now();
  let db: "ok" | "down" = "down";
  try {
    const { error } = await createAdminClient().from("organizations").select("id", { head: true, count: "estimated" }).limit(1).abortSignal(AbortSignal.timeout(8000));
    if (!error) db = "ok";
    else console.error("[Inventra health] database check failed:", error.message);
  } catch (err) {
    console.error("[Inventra health] database check failed:", err);
  }
  return NextResponse.json(
    { ok: db === "ok", db, ms: Date.now() - started },
    { status: db === "ok" ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
