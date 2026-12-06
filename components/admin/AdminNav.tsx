"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/traffic", label: "Website visitors" },
  { href: "/admin/downloads", label: "App downloads" },
  { href: "/admin/users", label: "Users & locations" },
  { href: "/admin/accounts", label: "Accounts" },
  { href: "/admin/recycle-bin", label: "Recycle bin" },
  { href: "/admin/broadcast", label: "Email businesses" },
  { href: "/admin/features", label: "Feature switches" },
  { href: "/admin/api", label: "API platform" },
  { href: "/admin/business-activity", label: "Business activity" },
  { href: "/admin/repairs", label: "Auto-repair" },
  { href: "/admin/activity", label: "Admin log" },
  { href: "/admin/support", label: "Support settings" },
];

export function AdminNav() {
  const pathname = usePathname();
  return (
    <nav className="mb-5 flex gap-1 overflow-x-auto border-b border-border" aria-label="Admin sections">
      {TABS.map((t) => {
        const active = t.href === "/admin" ? pathname === "/admin" : pathname.startsWith(t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className="-mb-px whitespace-nowrap px-3.5 py-2.5 text-[13px]"
            style={{
              fontWeight: active ? 700 : 500,
              color: active ? "var(--text)" : "var(--muted)",
              borderBottom: `2px solid ${active ? "var(--accent)" : "transparent"}`,
            }}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function RangePicker({ days, basePath }: { days: number; basePath: string }) {
  return (
    <div className="flex gap-1.5" role="group" aria-label="Date range">
      {[7, 30, 90].map((d) => (
        <Link
          key={d}
          href={`${basePath}?days=${d}`}
          aria-current={days === d ? "true" : undefined}
          className={`rounded-full border px-3 py-1 text-[12px] font-semibold ${days === d ? "border-accent bg-accent-weak text-accent-text" : "border-border text-text-2"}`}
        >
          {d} days
        </Link>
      ))}
    </div>
  );
}
