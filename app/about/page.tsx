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
          <h2 className="mb-1.5 text-[15px] font-semibold text-text">Who it is for</h2>
          <p>
            Inventra is made for the businesses that keep Nigeria trading: provision stores and
            supermarkets, pharmacies and patent medicine stores, wholesalers and distributors,
            boutiques, phone and electronics shops, building materials dealers and any
            shop with more than one branch. A single owner can run it alone on a phone, and a larger
            business can give each cashier, store keeper and manager their own login with only the
            permissions they need.
          </p>
        </section>
        <section>
          <h2 className="mb-1.5 text-[15px] font-semibold text-text">Why shops choose it</h2>
          <p>
            Prices are in naira and payments are made the way Nigerians pay: cash, POS, bank
            transfer and QR. Sales keep working when the network drops and sync when it returns. Every
            sale, stock change and refund is recorded with who did it, so missing goods and missing
            money are easy to trace. You can start free with no card, then move to a monthly or
            yearly plan when the business grows.
          </p>
        </section>
        <section>
          <h2 className="mb-1.5 text-[15px] font-semibold text-text">Who makes it</h2>
          <p>
            Royal Inventra is built and supported by Royalman Digital Concepts, a Nigerian software
            company that also runs Royalman Cloud for domains, web hosting and business websites.
          </p>
        </section>
        <section>
          <h2 className="mb-1.5 text-[15px] font-semibold text-text">Where we are</h2>
          <p>Angwan Lamu Junction, Ado, Karu, Nasarawa State, Nigeria. We serve businesses across Nigeria.</p>
        </section>
        <section id="help" className="scroll-mt-24">
          <h2 className="mb-1.5 text-[15px] font-semibold text-text">Help and support</h2>
          <p>
            Already using Inventra? Open <b>Support</b> from the menu inside your workspace to send us a
            message with your account details attached, so we can help faster. Every plan includes
            email and in-app support, and we are happy to walk your team through setup on a live demo
            call before or after you sign up.
          </p>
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
