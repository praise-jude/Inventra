"use server";

import fs from "node:fs/promises";
import { revalidatePath } from "next/cache";
import { requirePlatformAdmin } from "@/lib/queries/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { DOCTOR_RUN_NOW, DOCTOR_SWITCHES, REPAIR_SWITCHES, readDoctorSwitches } from "@/lib/doctor";
import { userError } from "@/lib/user-error";

async function log(email: string, action: string, id: string, label: string) {
  const { error } = await createAdminClient().from("admin_actions").insert({ admin_email: email, action, target_type: "auto_repair", target_id: id, target_label: label, details: {} });
  if (error) console.error("[Inventra] admin_actions insert failed:", error);
}

// Asks the server's auto-repair to run its checks now (a systemd path unit
// watches for this file). It deletes the file when it starts.
export async function requestDoctorRun(): Promise<void> {
  const { email } = await requirePlatformAdmin();
  try {
    await fs.writeFile(DOCTOR_RUN_NOW, new Date().toISOString());
  } catch {
    throw userError("Auto-repair isn't installed on this server yet.");
  }
  await log(email, "auto_repair.run_now", "run", "Run checks now");
}

export async function setRepairSwitch(key: string, enabled: boolean): Promise<void> {
  const { email } = await requirePlatformAdmin();
  const def = REPAIR_SWITCHES.find((s) => s.key === key);
  if (!def) throw userError("Unknown repair.");
  const current = await readDoctorSwitches();
  try {
    await fs.writeFile(DOCTOR_SWITCHES, JSON.stringify({ ...current, [key]: enabled }, null, 1));
  } catch {
    throw userError("Auto-repair isn't installed on this server yet.");
  }
  await log(email, enabled ? "auto_repair.enabled" : "auto_repair.disabled", key, def.label);
  revalidatePath("/admin/repairs");
}
