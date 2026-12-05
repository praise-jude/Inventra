import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { LandingPage } from "@/components/marketing/LandingPage";
import { PLANS } from "@/lib/billing-plans";

export const metadata: Metadata = {
  title: "Inventra — Smart Inventory. Smarter Business.",
  description:
    "Track inventory, manage sales, monitor stock, generate invoices, accept payments, and grow your business with Inventra — the AI-powered inventory and POS platform for SMEs.",
  openGraph: {
    title: "Inventra — Smart Inventory. Smarter Business.",
    description:
      "Run your entire business from one dashboard: inventory, POS, sales, customers, and profit analytics for SMEs.",
    url: "/",
    siteName: "Inventra",
    type: "website",
    images: [{ url: "/inventra-logo.svg", width: 512, height: 512, alt: "Inventra" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Inventra — Smart Inventory. Smarter Business.",
    description:
      "Track inventory, manage sales, and grow your business with Inventra's AI-powered platform for SMEs.",
    images: ["/inventra-logo.svg"],
    site: "@royalinventra",
  },
  alternates: { canonical: "/" },
};

const jsonLd = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "Inventra",
  applicationCategory: "BusinessApplication",
  operatingSystem: "Web, iOS, Android",
  description:
    "AI-powered inventory, POS, sales, and business management platform for SMEs — with offline sync, multi-branch support, and real-time analytics.",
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

export default async function RootPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) redirect("/dashboard");

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <LandingPage />
    </>
  );
}
