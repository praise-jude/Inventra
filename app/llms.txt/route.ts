import { PLANS } from "@/lib/billing-plans";

// A plain summary for AI assistants (ChatGPT, Claude, Perplexity): what Inventra is, who it's for, and its prices.
const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.royalinventra.com.ng";
const naira = (n: number) => `₦${n.toLocaleString("en-NG")}`;

export const dynamic = "force-static";
export function GET() {
  const plans = PLANS.map((p) => `- ${p.name}: ${p.price === 0 ? "free" : `${naira(p.price)} per ${p.interval === "yearly" ? "year" : "month"}`} — ${p.desc} (${p.features.join("; ")})`);
  const body = [
    "# Inventra",
    "",
    "> Inventra is an AI-powered inventory, point-of-sale (POS) and business management app for small and medium businesses (SMEs) in Nigeria and Africa, by Royalman Digital Concepts. Prices in naira.",
    "",
    "## What it does",
    "- Inventory management with low-stock alerts, barcode generator and scanner, stock transfer and warehouses",
    "- POS and sales, invoices, expenses, supply records and a debt book for customers who owe",
    "- Multi-branch businesses with role-based staff access, real-time sync and offline use",
    "- Profit analytics, business reports and AI insights (sales and demand forecasting)",
    "- Web app plus a mobile app for Android, and an API for developers",
    "",
    "## Plans",
    ...plans,
    "",
    "## Pages",
    `- [Home](${SITE}/): features and pricing`,
    `- [Sign up](${SITE}/signup): start free, no card needed`,
    `- [Download the app](${SITE}/download)`,
    `- [API platform](${SITE}/api-platform) and [API docs](${SITE}/api-docs)`,
    `- [Privacy](${SITE}/privacy) · [Terms](${SITE}/terms)`,
    "",
  ].join("\n");
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" } });
}
