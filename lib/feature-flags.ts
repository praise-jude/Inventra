// Platform-wide feature switches, controlled from /admin/features. Plain
// definitions (no server-only) so the sidebar, proxy and admin UI share
// one list. A flag with no row in platform_feature_flags is ON.

import { SERVICES } from "@/lib/api-platform/catalog";

export type FlagGroup = "Platform" | "App modules" | "APIs";

export interface FeatureFlagDef {
  key: string;
  label: string;
  description: string;
  group: FlagGroup;
  // App modules: URL prefixes that are blocked (and hidden from the
  // sidebar) while the flag is off.
  paths?: string[];
}

const PLATFORM: FeatureFlagDef[] = [
  { key: "signups", label: "New sign-ups", description: "Let new businesses create accounts with email and password.", group: "Platform" },
  { key: "api_platform", label: "API Platform", description: "Master switch for every API. Off returns 'temporarily unavailable' to all API calls.", group: "Platform" },
  { key: "api_billing", label: "API plan purchases & wallet top-ups", description: "Let customers buy API plans and top up their wallet.", group: "Platform" },
  { key: "site_tracking", label: "Website visitor tracking", description: "Record page views for the Website visitors report.", group: "Platform" },
  { key: "install_tracking", label: "App install tracking", description: "Record mobile app installs and opens for the App downloads report.", group: "Platform" },
  { key: "mobile_ads", label: "Mobile app ads", description: "Show AdMob banners to Free plan users in the mobile app.", group: "Platform" },
  { key: "rewarded_ads", label: "Rewarded ads", description: "Let Free plan users watch an ad in the mobile app for more Free plan room (up to 3 a day). Off until you turn it on.", group: "Platform" },
  { key: "online_shops", label: "Online shops", description: "Public shop pages and online ordering for every business.", group: "Platform" },
  { key: "winback_emails", label: "Win-back reminder emails", description: "Automatically email owners who stop using Inventra (at most once a month). Off until you turn it on.", group: "Platform" },
];

const MODULES: FeatureFlagDef[] = [
  { key: "module_sales", label: "Sales", description: "Recording and viewing sales.", group: "App modules", paths: ["/sales"] },
  { key: "module_invoices", label: "Invoices", description: "Customer invoices.", group: "App modules", paths: ["/invoices"] },
  { key: "module_customers", label: "Customers & debtors", description: "Customer credit and debtor tracking.", group: "App modules", paths: ["/debtors"] },
  { key: "module_cash_register", label: "Cash register", description: "Daily cash register open/close.", group: "App modules", paths: ["/cash-register"] },
  { key: "module_expenses", label: "Expenses", description: "Expense tracking.", group: "App modules", paths: ["/expenses"] },
  { key: "module_reports", label: "Reports", description: "Sales, profit and inventory reports.", group: "App modules", paths: ["/reports"] },
  { key: "module_suppliers", label: "Suppliers", description: "Supplier records.", group: "App modules", paths: ["/inventory/suppliers"] },
  { key: "module_supply_records", label: "Supply records", description: "Incoming supply deliveries.", group: "App modules", paths: ["/inventory/supply-records"] },
  { key: "module_warehouses", label: "Warehouses", description: "Multiple warehouse locations.", group: "App modules", paths: ["/inventory/warehouses"] },
  { key: "module_branches", label: "Branches & branch staff", description: "Branch management and branch staff.", group: "App modules", paths: ["/settings/branches", "/branch-staff"] },
  { key: "module_approvals", label: "Approvals", description: "Approval workflows for sales and staff.", group: "App modules", paths: ["/approvals", "/settings/approvals"] },
  { key: "module_audit_log", label: "Audit log", description: "Activity history for each business.", group: "App modules", paths: ["/audit-log"] },
  { key: "module_online_shop", label: "Online shop settings", description: "The Online shop page inside the app.", group: "App modules", paths: ["/online-shop"] },
  { key: "module_bank_transfers", label: "Bank transfers (automatic confirmation)", description: "The Bank Transfers page and the Wait for transfer button at the till.", group: "App modules", paths: ["/transfers"] },
  { key: "module_developers", label: "Developers area", description: "API keys, plans and logs inside the app.", group: "App modules", paths: ["/developers", "/settings/api-keys"] },
];

const APIS: FeatureFlagDef[] = SERVICES.map((s) => ({
  key: `api_${s.key}`,
  label: s.name,
  description: s.tagline,
  group: "APIs" as const,
}));

export const FEATURE_FLAGS: FeatureFlagDef[] = [...PLATFORM, ...MODULES, ...APIS];
export const FLAG_GROUPS: FlagGroup[] = ["Platform", "App modules", "APIs"];

export function flagByKey(key: string): FeatureFlagDef | undefined {
  return FEATURE_FLAGS.find((f) => f.key === key);
}

// Path prefixes blocked by the given set of disabled flag keys.
export function disabledPaths(disabled: Iterable<string>): string[] {
  const off = new Set(disabled);
  return MODULES.filter((m) => off.has(m.key)).flatMap((m) => m.paths ?? []);
}

export function isPathDisabled(pathname: string, paths: string[]): boolean {
  return paths.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}
