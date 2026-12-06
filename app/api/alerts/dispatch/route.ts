import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { dispatchPendingAlerts } from "@/lib/owner-reports";

// Pinged by the database (pg_net) whenever a trigger queues an owner alert.
// It takes no input and only sends alerts that are already queued (each is
// claimed once), so an outside caller can at most make one go out sooner.
export async function POST() {
  const sent = await dispatchPendingAlerts(createAdminClient());
  return NextResponse.json({ ok: true, sent });
}
