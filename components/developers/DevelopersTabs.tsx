"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/developers", label: "Overview" },
  { href: "/developers/keys", label: "API keys" },
  { href: "/developers/billing", label: "Plan & wallet" },
  { href: "/developers/logs", label: "Request logs" },
];

export function DevelopersTabs() {
  const pathname = usePathname();
  return (
    <div className="mb-5 flex gap-1 overflow-x-auto border-b border-border">
      {TABS.map((t) => {
        const active = t.href === "/developers" ? pathname === t.href : pathname.startsWith(t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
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
    </div>
  );
}
