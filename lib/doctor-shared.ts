// Types and the list of repair switches, shared by the admin page (client)
// and lib/doctor.ts (server).

export type CheckStatus = "ok" | "fixed" | "warn" | "bad" | "off";

export interface DoctorState {
  lastRun: string | null;
  lastRunRequested: string | null;
  checks: Record<string, { title: string; status: CheckStatus; detail: string; at: string }>;
  history: { at: string; kind: "repair" | "problem" | "cleared"; text: string }[];
  problemsOpen: { since: string; text: string }[];
  switches: Record<string, boolean>;
}

// The kinds of repair the admin can switch off. When off, the doctor
// reports the problem instead of fixing it.
export const REPAIR_SWITCHES = [
  { key: "restart", label: "Restart the website", note: "When it can't reach the database, its pages break, or it uses too much memory. At most once every 30 minutes." },
  { key: "rollback", label: "Switch back a broken update", note: "If pages still fail after a restart within 48 hours of an update, the previous version is put back and the broken update isn't reinstalled." },
  { key: "tunnel", label: "Restart the Cloudflare tunnel", note: "When the site works on the server but not from the internet. At most once every 30 minutes." },
  { key: "jobs", label: "Re-run failed scheduled jobs", note: "Billing, API tasks and debt reminders are re-run once. The daily report is never re-run (owners would get it twice); you are told instead." },
  { key: "alerts", label: "Send stuck owner alerts", note: "Deleted sales, big discounts and cash shortages whose alert didn't go out. Checked every 10 minutes." },
  { key: "cleanup", label: "Clean up old files", note: "Keeps the last 8 updates and trims big logs. Daily." },
] as const;
