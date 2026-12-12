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
    "> Inventra is an inventory, point-of-sale (POS) and business management app for small and medium businesses (SMEs) in Nigeria, by Royalman Digital Concepts. Prices in naira.",
    "",
    "## What it does",
    "- Inventory management with low-stock alerts, barcode generator and scanner, stock transfer, branches and warehouses",
    "- POS and sales with printed (58mm, 80mm, A4) and WhatsApp receipts, cash register open/close",
    "- Offline selling: when the network drops, the website till and Android app keep taking cash and card sales, saved on the device and sent automatically when the network returns",
    "- Payments: customers scan the shop's QR code or pay into its dedicated account number, and Inventra confirms the payment with Paystack automatically; a live Payments page shows every payment, per branch",
    "- Online shop at royalinventra.com.ng/shop/<shop-name>: customers order and pay online or on WhatsApp, with delivery areas priced by the owner",
    "- Scan & Go: shoppers scan products in store with their phone, pay, and show an exit pass",
    "- Debt book with reminders by email or WhatsApp; invoices, expenses and supply records",
    "- One-tap supplier reorder (low stock plus 30-day sales, sent on WhatsApp)",
    "- Daily owner report by email; profit analytics and reports with Excel, CSV and PDF export",
    "- Staff roles, approvals for discounts and voids, audit log, two-factor authentication",
    "- Web app plus an Android app, and a paid API platform for developers",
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
