import Link from "next/link";
import { requirePlatformAdmin } from "@/lib/queries/session";
import { ToastProvider } from "@/components/app/ToastProvider";
import { AdminNav } from "@/components/admin/AdminNav";

export const metadata = { title: "Admin control center" };

// Platform-admin shell. Wraps every /admin page in a ToastProvider — before
// this layout existed, /admin rendered outside the (app) group's provider,
// so suspend/reactivate feedback toasts silently went nowhere.
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { email } = await requirePlatformAdmin();
  return (
    <ToastProvider>
      <div className="min-h-screen bg-bg">
        <div className="mx-auto max-w-[1240px] px-4 py-6 sm:px-6">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <div className="text-[22px] font-bold tracking-tight">Admin control center</div>
              <div className="mt-[3px] text-text-2">Visitors, downloads, users, subscriptions and API revenue across all of Inventra.</div>
            </div>
            <div className="flex items-center gap-3 text-[12.5px] text-text-2">
              <span>{email}</span>
              <Link href="/dashboard" className="font-semibold text-accent-text">
                Back to app →
              </Link>
            </div>
          </div>
          <AdminNav />
          {children}
        </div>
      </div>
    </ToastProvider>
  );
}
