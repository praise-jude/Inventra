import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { LandingPage } from "@/components/marketing/LandingPage";
import { AdSense } from "@/components/ads/AdSense";
import { PLANS } from "@/lib/billing-plans";
import { FAQS } from "@/lib/faqs";

const HOME_TITLE = "Royal Inventra: Inventory & POS Software in Nigeria";

export const metadata: Metadata = {
  title: { absolute: HOME_TITLE },
  description:
    "Inventory & POS for Nigerian shops: sell fast, accept QR and transfer payments confirmed automatically, run an online shop and see daily profit. Start free.",
  openGraph: {
    title: HOME_TITLE,
    description:
      "Run your shop from one dashboard: stock, POS, QR and transfer payments, an online shop, branches, debts and daily profit.",
    url: "/",
    siteName: "Royal Inventra",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: HOME_TITLE,
    description: "Stock, POS, QR and transfer payments, an online shop and daily profit. Built for Nigerian shops.",
    site: "@royalinventra",
  },
  alternates: { canonical: "/" },
};

const jsonLd = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "Royal Inventra",
  alternateName: ["Inventra", "RoyalInventra"],
  applicationCategory: "BusinessApplication",
  operatingSystem: "Web, iOS, Android",
  description:
    "Inventory, POS and business management for Nigerian shops: automatic QR and bank transfer payments, an online shop with Scan & Go, multi-branch stock, debt reminders and daily profit reports.",
  url: "https://www.royalinventra.com.ng",
  publisher: {
    "@type": "Organization",
    name: "Royal Inventra",
    url: "https://www.royalinventra.com.ng",
    address: { "@type": "PostalAddress", streetAddress: "Angwan Lamu Junction, Ado", addressLocality: "Karu", addressRegion: "Nasarawa State", addressCountry: "NG" },
  },
  // Shown to Google as the app's feature list. Only features that work today.
  featureList: [
    "Inventory management with low stock alerts",
    "Point of sale (POS) with printed and WhatsApp receipts",
    "QR code and bank transfer payments confirmed automatically",
    "Live payments page for every branch",
    "Online shop with delivery areas and online payment",
    "Scan & Go self-checkout in store",
    "Barcode generator and scanner",
    "Multi-branch and warehouse stock with transfers",
    "Debt book with payment reminders",
    "One-tap supplier reorder on WhatsApp",
    "Daily owner report by email",
    "Invoices, expenses and supply records",
    "Cash register open and close",
    "Profit analytics and business reports, export to Excel, CSV and PDF",
    "Staff roles, approvals and audit log",
    "Two-factor authentication",
    "Offline selling: sales saved on the device and sent when the network returns",
    "Android mobile app",
    "REST API for developers",
  ],
  // Prices come from the real plans. No review stars: Google only allows them for reviews shown on the page that
  // real customers wrote, and invented ones can get the whole site removed from search.
  offers: {
    "@type": "AggregateOffer",
    priceCurrency: "NGN",
    lowPrice: "0",
    highPrice: String(Math.max(...PLANS.map((p) => p.price))),
    offerCount: String(PLANS.length),
  },
  // Only the X profile is real today — the other footer social links are
  // placeholders, so they're deliberately left out of sameAs rather than
  // asserting unverified profile URLs to search engines.
  sameAs: ["https://x.com/royalinventra"],
};

// The FAQ on the page, as questions and answers Google and AI assistants can read.
const faqLd = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: FAQS.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
};

export default async function RootPage() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (data?.claims?.sub) redirect("/dashboard");

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqLd) }}
      />
      <LandingPage />
      <AdSense />
    </>
  );
}
