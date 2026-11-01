// Client-safe catalog of the API Platform's services — names, pitch and
// billing model only (no handlers), so client components and the public
// /developers page can render it. Each key is also the API-key scope that
// unlocks the service, and the first path segment under /api/v1/.

export type ServiceKey =
  | "payments"
  | "shipping"
  | "barcode"
  | "accounting"
  | "stock"
  | "crm"
  | "analytics"
  | "notifications"
  | "storage"
  | "tax"
  | "identity"
  | "fraud"
  | "forecasting"
  | "marketplace"
  | "chatbot"
  | "loyalty"
  | "recommendations"
  | "documents"
  | "bills"
  | "whatsapp"
  | "push"
  | "maps"
  | "media"
  | "ai"
  | "fx";

export type ServiceCategory = "Commerce" | "Inventory" | "Business" | "Trust & Safety" | "Engagement" | "Fintech" | "Developer Tools";

export interface ServiceInfo {
  key: ServiceKey;
  name: string;
  category: ServiceCategory;
  icon: string;
  tagline: string;
  description: string;
  billing: "quota" | "wallet" | "fee";
  billingNote: string;
  sandbox: string;
  usesInventraData?: boolean;
}

export const SERVICES: ServiceInfo[] = [
  {
    key: "payments",
    name: "Payment Gateway",
    category: "Commerce",
    icon: "💳",
    tagline: "Collect card, bank transfer and USSD payments, settled straight to your bank.",
    description:
      "Create a settlement subaccount for your bank account, start checkouts, and verify payments. Powered by Paystack split payments, so funds settle directly to you.",
    billing: "fee",
    billingNote: "0.5% per successful payment (capped at ₦1,000), plus Paystack's standard fee",
    sandbox: "Uses Paystack test mode with test cards when configured; otherwise simulated checkouts.",
  },
  {
    key: "shipping",
    name: "Shipping & Delivery",
    category: "Commerce",
    icon: "🚚",
    tagline: "Live rates from GIG, DHL, Kwik and more, then book and track.",
    description: "Compare courier rates for a parcel, book a shipment with the courier you choose, and track it.",
    billing: "wallet",
    billingNote: "Rates are free; booking is charged from your wallet (courier rate + ₦250)",
    sandbox: "Shipbubble sandbox when configured; otherwise realistic simulated couriers.",
  },
  {
    key: "barcode",
    name: "Barcode & QR Generator",
    category: "Inventory",
    icon: "🏷️",
    tagline: "QR codes and 100+ barcode formats as SVG or PNG, with validation.",
    description: "Generate QR, EAN-13, UPC-A, Code 128, DataMatrix, PDF417 and more. Validate check digits and create valid EAN-13 codes.",
    billing: "quota",
    billingNote: "Included in your plan's monthly calls",
    sandbox: "Identical to live.",
  },
  {
    key: "accounting",
    name: "Accounting",
    category: "Business",
    icon: "📒",
    tagline: "Profit & loss, double-entry journal and trial balance from your sales and expenses.",
    description:
      "Generates a ready-to-import journal (CSV for QuickBooks, Xero, Sage) plus P&L and trial balance from the sales and expenses recorded in Inventra.",
    billing: "quota",
    billingNote: "Included in your plan's monthly calls",
    sandbox: "Reads your real Inventra data (read-only).",
    usesInventraData: true,
  },
  {
    key: "stock",
    name: "Stock Management",
    category: "Inventory",
    icon: "📦",
    tagline: "Real-time stock levels, adjustments, movements and valuation.",
    description: "Read stock levels and low-stock alerts, post receipts and adjustments, and value your inventory.",
    billing: "quota",
    billingNote: "Included in your plan's monthly calls",
    sandbox: "Reads are real; writes are validated and simulated (stock is not changed).",
    usesInventraData: true,
  },
  {
    key: "crm",
    name: "CRM",
    category: "Business",
    icon: "🤝",
    tagline: "Contacts, activity timeline, lifetime value and at-risk customers.",
    description: "Manage customer contacts and tags, log calls/notes/tasks, and get each customer's purchase stats.",
    billing: "quota",
    billingNote: "Included in your plan's monthly calls",
    sandbox: "Reads are real; writes are validated and simulated.",
    usesInventraData: true,
  },
  {
    key: "analytics",
    name: "Analytics",
    category: "Engagement",
    icon: "📊",
    tagline: "Track product events and funnels, and pull sales analytics.",
    description: "Send events from your apps, then query event counts, unique users and conversion funnels alongside sales KPIs.",
    billing: "quota",
    billingNote: "Included in your plan's monthly calls (batch up to 100 events per call)",
    sandbox: "Fully functional, stored separately from live data.",
    usesInventraData: true,
  },
  {
    key: "notifications",
    name: "SMS, Voice, Email & OTP",
    category: "Engagement",
    icon: "✉️",
    tagline: "Transactional SMS and email to Nigerian numbers, plus one-time passcodes.",
    description: "Send SMS (DND route, with a backup route) and email, and run OTP verification by SMS, voice call or email with expiry and attempt limits.",
    billing: "wallet",
    billingNote: "Per message from your wallet (SMS ₦6/page, email ₦2, OTP ₦8, voice OTP ₦25)",
    sandbox: "Nothing is sent; OTP codes are returned in the response for testing.",
  },
  {
    key: "storage",
    name: "Cloud Storage",
    category: "Business",
    icon: "☁️",
    tagline: "Store and serve files in private buckets with signed URLs.",
    description: "Upload objects by key, list by prefix, and hand out short-lived signed download links.",
    billing: "quota",
    billingNote: "Storage allowance by plan (100 MB to 100 GB)",
    sandbox: "Fully functional with a 50 MB sandbox allowance.",
  },
  {
    key: "tax",
    name: "Tax Calculation",
    category: "Commerce",
    icon: "🧮",
    tagline: "VAT and withholding tax for Nigeria and 10+ African countries.",
    description: "Calculate tax-inclusive or tax-exclusive totals per line item, exempt and zero-rated goods, and WHT deductions.",
    billing: "quota",
    billingNote: "Included in your plan's monthly calls",
    sandbox: "Identical to live.",
  },
  {
    key: "identity",
    name: "Identity Verification (KYC)",
    category: "Trust & Safety",
    icon: "🪪",
    tagline: "Verify NIN, BVN, CAC, faces, ID documents and IDs across Africa.",
    description: "Check identity numbers against government records, compare a selfie with an ID photo, read ID documents, and run ID checks in other African countries. Only match results are stored.",
    billing: "wallet",
    billingNote: "Per check from your wallet (NIN ₦150, BVN ₦120, CAC ₦250, bank ₦30, face ₦200, document ₦300, international ₦500)",
    sandbox: "Dojah sandbox when configured; otherwise deterministic test data. Face, document and international checks are simulated.",
  },
  {
    key: "fraud",
    name: "Fraud Detection",
    category: "Trust & Safety",
    icon: "🛡️",
    tagline: "Risk-score every transaction in milliseconds: approve, review or decline.",
    description:
      "Velocity checks, disposable emails, country mismatches, amount anomalies against your own history, card BIN checks and block/allow lists, with feedback learning.",
    billing: "quota",
    billingNote: "Included in your plan's monthly calls",
    sandbox: "Fully functional, separate history from live.",
  },
  {
    key: "forecasting",
    name: "Inventory Forecasting",
    category: "Inventory",
    icon: "🔮",
    tagline: "Demand forecasts, stock-out dates and reorder quantities.",
    description:
      "Forecasts each product's daily demand from sales history (trend-adjusted exponential smoothing), with safety stock and reorder points. Also forecasts any series you send.",
    billing: "quota",
    billingNote: "Included in your plan's monthly calls",
    sandbox: "Reads your real Inventra data (read-only).",
    usesInventraData: true,
  },
  {
    key: "marketplace",
    name: "Marketplace Integration",
    category: "Commerce",
    icon: "🛒",
    tagline: "Product feeds for Jumia, Konga, Google, Facebook/Instagram, Shopify and WooCommerce, plus order sync.",
    description: "Export your catalogue as channel-ready feeds and push marketplace orders in so stock stays correct everywhere.",
    billing: "quota",
    billingNote: "Included in your plan's monthly calls",
    sandbox: "Feeds are real; imported orders are stored separately and don't touch stock.",
    usesInventraData: true,
  },
  {
    key: "chatbot",
    name: "AI Support Chatbot",
    category: "Engagement",
    icon: "💬",
    tagline: "A support assistant that answers from your FAQs and live product prices and stock.",
    description:
      "Load your FAQs, then send customer messages and get accurate replies from your knowledge base and live catalogue, with automatic handoff to a human when it can't help.",
    billing: "quota",
    billingNote: "Included in your plan's monthly calls",
    sandbox: "Identical to live (reads your real catalogue, read-only).",
    usesInventraData: true,
  },
  {
    key: "loyalty",
    name: "Loyalty Programs",
    category: "Engagement",
    icon: "🎁",
    tagline: "Points, tiers and redemptions for your customers.",
    description: "Enrol members, award points on spend, redeem for discounts and move members through tiers automatically.",
    billing: "quota",
    billingNote: "Included in your plan's monthly calls",
    sandbox: "Fully functional, separate from live members.",
  },
  {
    key: "recommendations",
    name: "Product Recommendations",
    category: "Inventory",
    icon: "✨",
    tagline: "Frequently bought together, similar items and trending products.",
    description: "Recommendations learned from your real basket data, filtered to items that are in stock.",
    billing: "quota",
    billingNote: "Included in your plan's monthly calls",
    sandbox: "Reads your real Inventra data (read-only).",
    usesInventraData: true,
  },
  {
    key: "documents",
    name: "Document Management",
    category: "Business",
    icon: "🗂️",
    tagline: "Store, version, tag and generate PDFs (invoices and receipts).",
    description: "Upload documents with folders, tags and metadata, keep version history, and generate invoice/receipt PDFs from JSON.",
    billing: "quota",
    billingNote: "Counts towards your plan's storage allowance",
    sandbox: "Fully functional with a 50 MB sandbox allowance.",
  },
  {
    key: "bills",
    name: "Bills & VTU",
    category: "Fintech",
    icon: "⚡",
    tagline: "Sell airtime, data, electricity tokens, cable TV and exam PINs from your own app.",
    description:
      "One API for every major network, electricity company and TV provider. Verify a meter or smartcard, then buy. Safe retries with your own reference, so a customer is never charged twice.",
    billing: "wallet",
    billingNote: "Face value from your wallet, plus ₦100 on electricity and cable TV",
    sandbox: "VTpass sandbox when configured; otherwise simulated, with test numbers for failed and pending purchases.",
  },
  {
    key: "whatsapp",
    name: "WhatsApp Messaging",
    category: "Engagement",
    icon: "🟢",
    tagline: "Send order updates, receipts and payment reminders on WhatsApp.",
    description:
      "Connect your own WhatsApp Business number once, then send text and approved template messages through your Inventra key, with every message logged.",
    billing: "wallet",
    billingNote: "₦3 per message from your wallet. Connect your own WhatsApp Business account; Meta bills its message charges to you",
    sandbox: "Nothing is sent and no WhatsApp account is needed.",
  },
  {
    key: "push",
    name: "Push Notifications",
    category: "Engagement",
    icon: "🔔",
    tagline: "Send push notifications to your Android, iOS and web users.",
    description: "Connect your Firebase project once, then send to up to 100 devices per call. Expired device tokens are reported so you can remove them.",
    billing: "wallet",
    billingNote: "₦0.50 per device from your wallet. Connect your own Firebase project",
    sandbox: "Nothing is sent and no Firebase project is needed.",
  },
  {
    key: "maps",
    name: "Maps & Location",
    category: "Developer Tools",
    icon: "📍",
    tagline: "Turn addresses into coordinates, measure delivery distance and find places.",
    description: "Geocode addresses, get driving distance and time for delivery pricing, and search for businesses and places.",
    billing: "wallet",
    billingNote: "₦1 per request from your wallet. Connect your own Google Maps key; Google bills its usage to you",
    sandbox: "Simulated with major Nigerian cities and estimated distances. No key needed.",
  },
  {
    key: "media",
    name: "Image & Media",
    category: "Developer Tools",
    icon: "🖼️",
    tagline: "Upload product images and get fast, resized versions for every screen.",
    description: "Upload images, get thumbnail and web-optimised links automatically, and create any size you need.",
    billing: "wallet",
    billingNote: "₦2 per upload from your wallet. Connect your own Cloudinary account",
    sandbox: "Simulated: nothing is uploaded and no account is needed.",
  },
  {
    key: "ai",
    name: "AI Business Assistant",
    category: "Developer Tools",
    icon: "🤖",
    tagline: "Write product descriptions, draft customer replies, summarise and sort text.",
    description: "Ready-made AI tasks for businesses, in English, Pidgin, Yoruba, Igbo or Hausa. No AI account or dollar card needed.",
    billing: "wallet",
    billingNote: "₦15 per task from your wallet",
    sandbox: "Returns realistic sample text; no AI is called.",
  },
  {
    key: "fx",
    name: "Exchange Rates",
    category: "Developer Tools",
    icon: "💱",
    tagline: "Currency rates and conversion, including naira, for multi-currency pricing.",
    description: "Get the latest rates against any base currency and convert amounts. Rates update daily and are reference rates, not bank or parallel-market rates.",
    billing: "quota",
    billingNote: "Included in your plan's monthly calls",
    sandbox: "Fixed sample rates, so your tests give the same answer every time.",
  },
];

export const SERVICE_KEYS = SERVICES.map((s) => s.key);

export function serviceByKey(key: string): ServiceInfo | undefined {
  return SERVICES.find((s) => s.key === key);
}

export const SERVICE_CATEGORIES: ServiceCategory[] = ["Commerce", "Fintech", "Inventory", "Business", "Trust & Safety", "Engagement", "Developer Tools"];
