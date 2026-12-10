"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { isAdminRole } from "@/lib/roles";

// Manager/Cashier/Warehouse ("branch" roles) get a deliberately narrow
// sidebar — Products, Inventory, Sales, Invoices, Reports, Expenses,
// Notifications, plus Dashboard — everything admin-adjacent (branch
// management, staff, approvals, suppliers, cash reconciliation, customer
// credit) is owner/admin-only now. Reports/Expenses used to be
// managerOnly (Manager-tier+); widened to everyone since branch roles
// need them too. Branch Staff's sidebar entry was removed outright —
// Admin already reaches the same feature via the Staff panel on
// /settings/branches, and Manager no longer gets a dedicated nav entry
// for it (the page itself still works if linked directly).
const NAV = [
  { href: "/dashboard", label: "Dashboard", icon: "▦" },
  { href: "/products", label: "Products", icon: "📦" },
  { href: "/inventory", label: "Inventory", icon: "🗃️" },
  { href: "/sales", label: "Sales", icon: "🧾", hideForWarehouse: true },
  { href: "/invoices", label: "Invoices", icon: "📄", hideForWarehouse: true },
  { href: "/debtors", label: "Customers", icon: "💵", adminOnly: true },
  { href: "/cash-register", label: "Cash Register", icon: "🧮", adminOnly: true },
  { href: "/inventory/suppliers", label: "Suppliers", icon: "🚚", adminOnly: true },
  { href: "/inventory/supply-records", label: "Supply Records", icon: "🚛", adminOnly: true, requiresSupplyView: true },
  { href: "/inventory/warehouses", label: "Warehouses", icon: "🏬", adminOnly: true },
  { href: "/reports", label: "Reports", icon: "📈" },
  { href: "/audit-log", label: "Audit Log", icon: "🛡️", adminOnly: true },
  { href: "/expenses", label: "Expenses", icon: "💸" },
  { href: "/settings/branches", label: "Branches", icon: "👥", adminOnly: true },
  { href: "/approvals", label: "Approvals", icon: "✅", adminOnly: true },
  { href: "/notifications", label: "Notifications", icon: "🔔" },
  { href: "/billing", label: "Billing", icon: "💳", adminOnly: true },
  { href: "/online-shop", label: "Online Shop", icon: "🛍️", adminOnly: true },
  { href: "/transfers", label: "Payments", icon: "💰", hideForWarehouse: true },
  { href: "/developers", label: "Developers", icon: "🧩", adminOnly: true },
  { href: "/settings", label: "Settings", icon: "⚙️", adminOnly: true },
];

export function Sidebar({
  orgName,
  plan,
  tier,
  inventoryBadge,
  canViewSupplyRecords,
  role,
  hiddenPaths,
  isPlatformAdmin,
  open,
  onNavigate,
}: {
  orgName: string;
  plan: string;
  // Free vs Premium (see lib/entitlements.ts) — a lapsed Premium
  // subscription reads as "free" here same as a brand-new org; there's no
  // separate past_due/suspended banner state anymore, Phase F retired the
  // hard-block gate these used to warn about.
  tier: "free" | "premium";
  inventoryBadge: number;
  // has_permission('supply_records','view') — unlike the other *Only flags
  // (role-tier-derived), this is a real per-org override lookup (Manager
  // true by default, Staff only if an admin granted it), so it comes in as
  // a prop rather than being computed here from `role` alone.
  canViewSupplyRecords: boolean;
  role: string;
  hiddenPaths: string[];
  // Only the PLATFORM_ADMIN_EMAILS accounts; never an org's own owner/admin.
  isPlatformAdmin: boolean;
  open: boolean;
  onNavigate: () => void;
}) {
  const pathname = usePathname();
  const isAdmin = isAdminRole(role);
  const [collapsed, setCollapsed] = useState(false);

  function toggleCollapsed() {
    setCollapsed((prev) => !prev);
  }

  const nav = NAV.filter(
    (item) =>
      (!item.adminOnly || isAdmin) &&
      (!item.hideForWarehouse || role !== "warehouse") &&
      (!item.requiresSupplyView || canViewSupplyRecords) &&
      !hiddenPaths.some((p) => item.href === p || item.href.startsWith(`${p}/`)),
  );
  const activeHref = [...nav].sort((a, b) => b.href.length - a.href.length).find((item) => pathname.startsWith(item.href))?.href;

  return (
    <aside
      className={`app-sidebar flex h-screen flex-shrink-0 flex-col border-r border-border bg-surface transition-[width] duration-200 ${open ? "open" : ""} ${collapsed ? "w-[72px]" : "w-[236px]"}`}
      style={{ position: "sticky", top: 0 }}
    >
      <div className="flex items-center gap-2.5 px-4 pb-3 pt-4">
        <Image src="/inventra-logo.svg" alt="" width={30} height={30} className="h-[30px] w-[30px] flex-shrink-0" />
        {!collapsed && (
          <div className="min-w-0 flex-1">
            <div className="text-[15px] font-bold tracking-tight">Inventra</div>
          </div>
        )}
        <button
          onClick={toggleCollapsed}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="hidden h-6 w-6 flex-shrink-0 items-center justify-center rounded-[6px] text-[12px] text-muted hover:bg-hover hover:text-text min-[881px]:flex"
        >
          <span aria-hidden="true">{collapsed ? "»" : "«"}</span>
        </button>
      </div>
      <div className="px-3 pb-2.5 pt-1">
        <button
          title={`${orgName} · ${plan} plan`}
          className={`flex w-full items-center gap-2.5 rounded-[9px] border border-border bg-surface-2 p-2 text-left hover:bg-hover ${collapsed ? "justify-center" : ""}`}
        >
          <div
            aria-hidden="true"
            className="h-6 w-6 flex-shrink-0 rounded-[6px]"
            style={{ background: "linear-gradient(135deg,#2563eb,#4f46e5)" }}
          />
          {!collapsed && (
            <>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-semibold text-text">{orgName}</div>
                <div className="text-[11px] capitalize text-muted">{plan} plan</div>
              </div>
              <span aria-hidden="true" className="text-[11px] text-faint">⌄</span>
            </>
          )}
        </button>
      </div>
      <nav className="scroll flex-1 overflow-y-auto px-2.5 py-1">
        {nav.map((item) => {
          const active = item.href === activeHref;
          const badge = item.href === "/inventory" && inventoryBadge > 0 ? inventoryBadge : null;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              title={collapsed ? item.label : undefined}
              aria-current={active ? "page" : undefined}
              className={`mb-0.5 flex items-center gap-2.5 rounded-[9px] px-2.5 py-2 text-[13.5px] hover:bg-hover ${collapsed ? "justify-center" : ""}`}
              style={{
                fontWeight: active ? 700 : 500,
                color: active ? "var(--accent-text)" : "var(--text-2)",
                background: active ? "var(--accent-weak)" : "transparent",
              }}
            >
              <span aria-hidden="true" className="w-[18px] text-center text-[15px]" style={{ filter: "grayscale(.2)" }}>
                {item.icon}
              </span>
              {!collapsed && <span className="flex-1">{item.label}</span>}
              {badge !== null && !collapsed && (
                <span className="rounded-[20px] bg-amber-weak px-1.5 py-px font-mono text-[10.5px] font-bold text-amber">
                  {badge}
                </span>
              )}
            </Link>
          );
        })}
        {isPlatformAdmin && (
          <Link
            href="/admin"
            onClick={onNavigate}
            title={collapsed ? "Admin control center" : undefined}
            className={`mt-3 flex items-center gap-2.5 rounded-[9px] border border-accent px-2.5 py-2 text-[13.5px] font-semibold text-accent-text hover:bg-accent-weak ${collapsed ? "justify-center" : ""}`}
          >
            <span aria-hidden="true" className="w-[18px] text-center text-[15px]">
              👑
            </span>
            {!collapsed && <span className="flex-1">Admin control center</span>}
          </Link>
        )}
      </nav>
      {!collapsed && tier === "free" && (
        <div className="border-t border-border p-2.5">
          <div
            className="rounded-[11px] border border-border p-3"
            style={{ background: "linear-gradient(150deg,var(--accent-weak),transparent)" }}
          >
            <div className="mb-0.5 text-[12.5px] font-bold">Free Plan</div>
            <div className="mb-2.5 text-[11.5px] leading-snug text-text-2">Upgrade to Premium for unlimited inventory, receipt printing, reports, and more.</div>
            <Link
              href="/billing"
              onClick={onNavigate}
              className="flex h-8 w-full items-center justify-center rounded-[7px] bg-accent text-[12.5px] font-semibold text-white"
            >
              Upgrade
            </Link>
          </div>
        </div>
      )}
    </aside>
  );
}
