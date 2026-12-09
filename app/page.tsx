import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { LandingPage } from "@/components/marketing/LandingPage";
import { PLANS } from "@/lib/billing-plans";

const HOME_TITLE = "Royal Inventra: Inventory & POS Software in Nigeria";

export const metadata: Metadata = {
  title: { absolute: HOME_TITLE },
  description:
    "Track stock, sell fast with POS, send invoices, confirm bank transfers and see your daily profit. Inventory software built for Nigerian shops. Start free.",
  openGraph: {
    title: HOME_TITLE,
    description:
      "Run your entire business from one dashboard: inventory, POS, sales, customers, and profit analytics for SMEs.",
    url: "/",
    siteName: "Royal Inventra",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: HOME_TITLE,
    description: "Track stock, sell fast with POS, confirm transfers and see your daily profit. Built for Nigerian shops.",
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
  const { data } = await supabase.auth.getClaims();
  if (data?.claims?.sub) redirect("/dashboard");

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
