import type { Metadata } from "next";
import Link from "next/link";
import { AdSense } from "@/components/ads/AdSense";

export const metadata: Metadata = {
  title: "About Royal Inventra",
  description: "Who makes Royal Inventra, the inventory and POS software for Nigerian shops, and where to find us.",
  alternates: { canonical: "/about" },
};

export default function AboutPage() {
  return (
    <div className="mx-auto max-w-[680px] px-8 py-14 text-text">
      <h1 className="mb-6 text-2xl font-bold tracking-tight">About Royal Inventra</h1>
      <div className="space-y-6 leading-relaxed text-text-2">
        <p>
          Royal Inventra is inventory, point-of-sale and business management software built in
          Nigeria for Nigerian shops, supermarkets, pharmacies and other retailers. It runs on the
          web and as an Android app, and keeps selling even when the network drops.
        </p>
        <section>
          <h2 className="mb-1.5 text-[15px] font-semibold text-text">What it does</h2>
          <p>
            Shop owners use it to track stock across branches and warehouses, sell at the till with
            printed or WhatsApp receipts, accept QR and bank transfer payments that are confirmed
            automatically, run an online shop, keep a debt book with reminders, and see their
            profit every day.
          </p>
        </section>
        <section>
          <h2 className="mb-1.5 text-[15px] font-semibold text-text">Where we are</h2>
          <p>Angwan Lamu Junction, Ado, Karu, Nasarawa State, Nigeria. We serve businesses across Nigeria.</p>
        </section>
        <section>
          <h2 className="mb-1.5 text-[15px] font-semibold text-text">Talk to us</h2>
          <p>
            Email{" "}
            <a href="mailto:support@royalinventra.com.ng" className="font-semibold text-accent-text">support@royalinventra.com.ng</a>
            , or{" "}
            <Link href="/signup" className="font-semibold text-accent-text">start free</Link>{" "}
            with no card needed.
          </p>
        </section>
      </div>
      <AdSense />
    </div>
  );
}
