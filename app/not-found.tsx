import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Page not found", robots: { index: false, follow: true } };

export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-bg px-4 text-text">
      <div className="max-w-md text-center">
        <div className="text-[13px] font-bold uppercase tracking-wide text-accent-text">404</div>
        <h1 className="mt-2 text-[28px] font-extrabold tracking-tight">This page doesn&apos;t exist</h1>
        <p className="mt-2 text-text-2">The link may be old or mistyped.</p>
        <div className="mt-6 flex justify-center gap-3">
          <Link href="/" className="rounded-[10px] bg-accent px-4 py-2.5 text-[14px] font-semibold text-white">
            Go to the home page
          </Link>
          <Link href="/login" className="rounded-[10px] border border-border px-4 py-2.5 text-[14px] font-semibold">
            Log in
          </Link>
        </div>
      </div>
    </main>
  );
}
