import "server-only";
import fs from "node:fs/promises";

// Shared with scripts/server/inventra-doctor.mjs (the server's auto-repair),
// which writes the state file and reads the requests folder.
export const DOCTOR_DIR = process.env.INVENTRA_DOCTOR_DIR || "/var/lib/inventra";
export const DOCTOR_STATE = `${DOCTOR_DIR}/doctor.json`;
export const DOCTOR_SWITCHES = `${DOCTOR_DIR}/requests/switches.json`;
export const DOCTOR_RUN_NOW = `${DOCTOR_DIR}/requests/run-now`;

import type { DoctorState } from "@/lib/doctor-shared";
export { REPAIR_SWITCHES, type CheckStatus, type DoctorState } from "@/lib/doctor-shared";

export async function readDoctorState(): Promise<DoctorState | null> {
  try {
    const raw = JSON.parse(await fs.readFile(DOCTOR_STATE, "utf8"));
    return {
      lastRun: raw.lastRun ?? null,
      lastRunRequested: raw.lastRunRequested ?? null,
      checks: raw.checks ?? {},
      history: Array.isArray(raw.history) ? raw.history : [],
      problemsOpen: Array.isArray(raw.problemsOpen) ? raw.problemsOpen : [],
      switches: raw.switches ?? {},
    };
  } catch {
    return null;
  }
}

export async function readDoctorSwitches(): Promise<Record<string, boolean>> {
  try {
    return JSON.parse(await fs.readFile(DOCTOR_SWITCHES, "utf8"));
  } catch {
    return {};
  }
}
