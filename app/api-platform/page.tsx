import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  Boxes,
  Building2,
  Check,
  Code2,
  CreditCard,
  GraduationCap,
  KeyRound,
  Landmark,
  MessageCircle,
  MessageSquare,
  Rocket,
  ShieldCheck,
  Store,
  Truck,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import { Navbar } from "@/components/marketing/Navbar";
import { Footer } from "@/components/marketing/Footer";
import { SERVICES, type ServiceKey } from "@/lib/api-platform/catalog";
import { API_PLANS, PAYMENT_FEE, SANDBOX_LIMITS, WALLET_PRICES } from "@/lib/api-platform/plans";
import { isLive } from "@/lib/api-platform/availability";

const TITLE = "Inventra APIs: payments, bills, SMS, WhatsApp, KYC and AI for Nigerian businesses";
const DESCRIPTION =
  "Accept payments, sell airtime and electricity, send SMS and WhatsApp messages, verify NIN, BVN and faces, and run inventory with one API key. Priced in naira, free sandbox.";

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: "/api-platform" },
  openGraph: { title: TITLE, description: DESCRIPTION, url: "/api-platform", type: "website", images: ["/inventra-logo.svg"] },
  twitter: { card: "summary", title: TITLE, description: DESCRIPTION },
};

const naira = (n: number) => `₦${n.toLocaleString("en-NG")}`;

const AUDIENCES = [
  { icon: Store, title: "Online stores", body: "Take payments, ship orders and keep stock in sync with Jumia, Konga and Instagram." },
  { icon: Landmark, title: "Fintechs & lenders", body: "Verify NIN, BVN and bank accounts before you disburse, and score every transaction for fraud." },
  { icon: GraduationCap, title: "Schools, churches & SMEs", body: "Send fee reminders, receipts and alerts by SMS and email, and collect payments online." },
  { icon: Truck, title: "Logistics & delivery", body: "Compare courier rates, book pickups and track parcels across Nigeria from one call." },
  { icon: Code2, title: "Developers & agencies", body: "Build client apps faster: one key, one bill and one set of docs instead of six vendors." },
];

interface Featured {
  key: ServiceKey;
  icon: typeof CreditCard;
  title: string;
  pitch: string;
  points: string[];
  price: string;
  endpoint: string;
}

const FEATURED: Featured[] = [
  {
    key: "payments",
    icon: CreditCard,
    title: "Payment Gateway",
    pitch: "Get paid by card, bank transfer and USSD. Money settles straight into your own bank account.",
    points: ["Hosted checkout, nothing to build", "Automatic settlement to your account", "Verify any payment with one call"],
    price: `${PAYMENT_FEE.percent}% per payment, capped at ${naira(PAYMENT_FEE.capNaira)}`,
    endpoint: "POST /payments/checkouts",
  },
  {
    key: "bills",
    icon: Zap,
    title: "Bills & VTU",
    pitch: "Sell airtime, data, electricity tokens, cable TV and exam PINs from your own app or website.",
    points: ["Every major network and electricity company", "Meter and smartcard name check before paying", "Safe retries, so nobody is charged twice"],
    price: `Face value + ${naira(WALLET_PRICES.bill_service_fee)} on electricity and cable`,
    endpoint: "POST /bills/purchase",
  },
  {
    key: "whatsapp",
    icon: MessageCircle,
    title: "WhatsApp Messaging",
    pitch: "Send order updates, receipts and reminders where your customers already are.",
    points: ["Connect your own WhatsApp Business number", "Text and approved template messages", "Every message logged in one place"],
    price: `${naira(WALLET_PRICES.whatsapp_message)} per message, plus Meta's own charges`,
    endpoint: "POST /whatsapp/messages",
  },
  {
    key: "notifications",
    icon: MessageSquare,
    title: "SMS, Voice, Email & OTP",
    pitch: "Login codes, order updates and reminders that reach Nigerian numbers, including DND lines.",
    points: ["OTP by SMS, voice call or email, with expiry and lockout", "Transactional SMS to up to 100 numbers", "Branded email from your business name"],
    price: `SMS ${naira(WALLET_PRICES.sms_segment)} · OTP ${naira(WALLET_PRICES.otp_sms)} · email ${naira(WALLET_PRICES.email)}`,
    endpoint: "POST /notifications/otp",
  },
  {
    key: "identity",
    icon: ShieldCheck,
    title: "Identity Verification (KYC)",
    pitch: "Know who you're dealing with before you lend, sell or onboard. Match scores, not guesswork.",
    points: ["NIN, BVN, phone, bank and CAC checks", "Selfie-to-ID face match and ID document checks", "ID checks in other African countries"],
    price: `NIN ${naira(WALLET_PRICES.kyc_nin)} · BVN ${naira(WALLET_PRICES.kyc_bvn)} · CAC ${naira(WALLET_PRICES.kyc_cac)}`,
    endpoint: "POST /identity/nin",
  },
  {
    key: "stock",
    icon: Boxes,
    title: "Inventory Suite",
    pitch: "Real-time stock, barcodes, demand forecasts and marketplace feeds, connected to your Inventra data.",
    points: ["Stock levels, adjustments and valuation", "Reorder dates from your own sales history", "Product feeds for Jumia, Konga, Google & Shopify"],
    price: "Included in every plan",
    endpoint: "GET /forecasting/reorder",
  },
];

const FEATURED_KEYS = new Set<ServiceKey>(["payments", "bills", "whatsapp", "notifications", "identity", "stock", "forecasting", "barcode", "marketplace"]);

const FAQS = [
  {
    q: "Do I need to be a developer to use this?",
    a: "Your developer (or agency) connects the API to your website or app once. After that everything runs automatically, and you manage keys, usage and billing from the Developers area in Inventra. If you don't have a developer, our support team can point you to one.",
  },
  {
    q: "How do I pay?",
    a: "In naira, through Paystack. Choose a monthly plan for your API calls, and top up a prepaid wallet for pay-per-use services like SMS and identity checks. No dollar card needed.",
  },
  {
    q: "Can I test before paying?",
    a: `Yes. Sandbox keys are free forever with ${SANDBOX_LIMITS.monthlyCalls.toLocaleString()} test calls a month. In sandbox nothing is charged, no SMS is sent and your real stock is never touched.`,
  },
  {
    q: "Where does the money from the Payment Gateway go?",
    a: "Straight to your own bank account. You register your account once, and Paystack settles every payment to it automatically. We only take our small fee per successful payment.",
  },
  {
    q: "Is customer identity data safe?",
    a: "We return verification results to you but only store whether a check matched, with the ID number masked. We never keep names, dates of birth or photos from identity lookups.",
  },
  {
    q: "Why do some APIs ask me to connect my own account?",
    a: "WhatsApp, Maps, Image & Media and Push Notifications run on your own WhatsApp Business, Google Maps, Cloudinary and Firebase accounts, because those companies tie usage to the account holder. You connect once, your details are encrypted, and any charges from those companies go to you. Our small fee per call is on top.",
  },
  {
    q: "What if a bill payment gets stuck?",
    a: "It shows as pending until the provider gives a final answer. If it fails, your wallet is refunded automatically. Retrying with the same reference never buys twice.",
  },
  {
    q: "What happens if I go over my monthly calls?",
    a: "Calls pause with a clear message until the next month or until you upgrade, so you're never surprised by a bill. You can see your usage live in the Developers area.",
  },
];

function EarlyAccess() {
  return <span className="rounded-full bg-amber-weak px-2.5 py-0.5 text-[11px] font-bold text-amber">Early access</span>;
}

export default function ApiPlatformPage() {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQS.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
  };
  const others = SERVICES.filter((s) => !FEATURED_KEYS.has(s.key));

  return (
    <div className="min-h-screen bg-bg text-text">
      <Navbar />
      <main>
        {/* Hero */}
        <section className="relative isolate overflow-hidden">
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
            <div className="absolute -left-32 -top-24 h-[420px] w-[420px] rounded-full opacity-30 blur-[110px]" style={{ background: "var(--teal)" }} />
            <div className="absolute -right-24 top-10 h-[380px] w-[380px] rounded-full opacity-25 blur-[110px]" style={{ background: "var(--accent)" }} />
          </div>
          <div className="mx-auto grid max-w-7xl items-center gap-12 px-5 pb-20 pt-14 sm:px-8 sm:pt-20 lg:grid-cols-[1.1fr_1fr]">
            <div>
              <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-border bg-surface/80 px-3.5 py-1.5 text-[13px] font-semibold text-text-2 shadow-[var(--shadow-sm)]">
                <span className="h-1.5 w-1.5 rounded-full bg-green" />
                New: Inventra API Platform
              </div>
              <h1 className="text-[38px] font-extrabold leading-[1.08] tracking-tight sm:text-[52px]">
                Get paid, send OTPs and verify customers{" "}
                <span className="bg-clip-text text-transparent" style={{ backgroundImage: "linear-gradient(90deg, var(--teal), var(--accent))" }}>
                  with one API key
                </span>
              </h1>
              <p className="mt-6 max-w-xl text-[17px] leading-relaxed text-text-2">
                {SERVICES.length} business APIs built for Nigeria: payments, bills, SMS, WhatsApp, KYC, AI, inventory and more. Priced in naira, billed through Paystack, and free to test today.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link href="/signup" className="inline-flex h-12 items-center gap-2 rounded-[10px] bg-accent px-6 text-[15px] font-semibold text-white shadow-[var(--shadow)] hover:brightness-[1.06]">
                  Get your free sandbox key <ArrowRight size={17} aria-hidden="true" />
                </Link>
                <a href="#pricing" className="inline-flex h-12 items-center rounded-[10px] border border-border bg-surface px-6 text-[15px] font-semibold hover:bg-hover">
                  See pricing
                </a>
              </div>
              <ul className="mt-7 flex flex-wrap gap-x-5 gap-y-2 text-[13.5px] text-text-2">
                {["Prices in naira", "Pay with Paystack", "No dollar card", `${SANDBOX_LIMITS.monthlyCalls.toLocaleString()} free test calls/month`].map((t) => (
                  <li key={t} className="flex items-center gap-1.5">
                    <Check size={15} className="text-green" aria-hidden="true" /> {t}
                  </li>
                ))}
              </ul>
            </div>
            <div className="overflow-hidden rounded-2xl border border-border bg-[#0b1220] shadow-[var(--shadow-lg)]">
              <div className="flex items-center gap-1.5 border-b border-white/10 px-4 py-3">
                <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
                <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
                <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
                <span className="ml-3 font-mono text-[12px] text-white/50">Send a login code</span>
              </div>
              <pre className="overflow-x-auto p-5 font-mono text-[12.5px] leading-relaxed text-[#dbe5ff]">
{`POST /api/v1/notifications/otp
Authorization: Bearer inv_live_••••

{ "channel": "sms",
  "to": "08031234567",
  "appName": "MyShop" }`}
                <span className="text-[#7ee2a8]">{`

→ 201 Created
{ "otpId": "6a1f…",
  "expiresAt": "2026-10-15T12:10:00Z",
  "delivery": "sent" }`}</span>
              </pre>
            </div>
          </div>
        </section>

        {/* Audiences */}
        <section className="border-y border-border bg-surface-2" aria-labelledby="who">
          <div className="mx-auto max-w-7xl px-5 py-16 sm:px-8">
            <h2 id="who" className="text-center text-[28px] font-extrabold tracking-tight sm:text-[34px]">
              Built for businesses like yours
            </h2>
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              {AUDIENCES.map(({ icon: Icon, title, body }) => (
                <div key={title} className="rounded-2xl border border-border bg-surface p-5">
                  <Icon size={22} className="text-accent" aria-hidden="true" />
                  <div className="mt-3 text-[15px] font-bold">{title}</div>
                  <p className="mt-1.5 text-[13.5px] leading-relaxed text-text-2">{body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Featured */}
        <section className="mx-auto max-w-7xl px-5 py-20 sm:px-8" aria-labelledby="featured">
          <div className="max-w-2xl">
            <h2 id="featured" className="text-[30px] font-extrabold tracking-tight sm:text-[38px]">
              The APIs businesses ask for most
            </h2>
            <p className="mt-3 text-[16px] text-text-2">Start with one, add the rest whenever you need them. Same key, same bill.</p>
          </div>
          <div className="mt-10 grid gap-5 md:grid-cols-2">
            {FEATURED.map(({ key, icon: Icon, title, pitch, points, price, endpoint }) => (
              <article key={key} id={key} className="flex scroll-mt-24 flex-col rounded-2xl border border-border bg-surface p-6 shadow-[var(--shadow-sm)]">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent-weak">
                    <Icon size={22} className="text-accent-text" aria-hidden="true" />
                  </div>
                  {!isLive(key) && <EarlyAccess />}
                </div>
                <h3 className="mt-4 text-[20px] font-bold">{title}</h3>
                <p className="mt-2 text-[14.5px] leading-relaxed text-text-2">{pitch}</p>
                <ul className="mt-4 flex flex-1 flex-col gap-2 text-[14px]">
                  {points.map((p) => (
                    <li key={p} className="flex gap-2">
                      <Check size={17} className="mt-0.5 shrink-0 text-green" aria-hidden="true" />
                      {p}
                    </li>
                  ))}
                </ul>
                <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-border-2 pt-4">
                  <span className="text-[13.5px] font-semibold">{price}</span>
                  <code className="rounded-md bg-hover px-2 py-1 font-mono text-[11.5px] text-text-2">{endpoint}</code>
                </div>
              </article>
            ))}
          </div>
        </section>

        {/* Everything else */}
        <section className="mx-auto max-w-7xl px-5 pb-20 sm:px-8" aria-labelledby="more">
          <h2 id="more" className="text-[24px] font-extrabold tracking-tight">
            Plus {others.length} more APIs, all on the same key
          </h2>
          <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {others.map((s) => (
              <div key={s.key} id={s.key} className="flex scroll-mt-24 gap-3 rounded-xl border border-border bg-surface p-4">
                <span className="text-[20px]" aria-hidden="true">
                  {s.icon}
                </span>
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-[14.5px] font-bold">
                    {s.name}
                    {!isLive(s.key) && <EarlyAccess />}
                  </div>
                  <p className="mt-0.5 text-[13px] text-text-2">{s.tagline}</p>
                  <p className="mt-1.5 text-[12px] text-muted">{s.billingNote}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Comparison */}
        <section className="border-y border-border bg-surface-2" aria-labelledby="why">
          <div className="mx-auto max-w-5xl px-5 py-20 sm:px-8">
            <h2 id="why" className="text-center text-[28px] font-extrabold tracking-tight sm:text-[34px]">
              One platform instead of six vendors
            </h2>
            <div className="mt-10 grid gap-5 md:grid-cols-2">
              <div className="rounded-2xl border border-border bg-surface p-6">
                <div className="text-[15px] font-bold text-text-2">Doing it yourself</div>
                <ul className="mt-4 flex flex-col gap-3 text-[14.5px]">
                  {[
                    "Separate accounts for payments, SMS, KYC, shipping, storage and email",
                    "Several bills, some in dollars",
                    "Different docs, keys and error formats for each",
                    "No single view of usage and spend",
                  ].map((t) => (
                    <li key={t} className="flex gap-2.5">
                      <X size={17} className="mt-0.5 shrink-0 text-red" aria-hidden="true" />
                      {t}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="rounded-2xl border border-accent bg-surface p-6 shadow-[var(--shadow)]">
                <div className="text-[15px] font-bold text-accent-text">With Inventra</div>
                <ul className="mt-4 flex flex-col gap-3 text-[14.5px]">
                  {[
                    `One account and one API key for ${SERVICES.length} services`,
                    "One naira bill, paid through Paystack",
                    "One consistent API with request logs for every call",
                    "Live usage and wallet balance in your dashboard",
                  ].map((t) => (
                    <li key={t} className="flex gap-2.5">
                      <Check size={17} className="mt-0.5 shrink-0 text-green" aria-hidden="true" />
                      {t}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* How it works */}
        <section className="mx-auto max-w-7xl px-5 py-20 sm:px-8" aria-labelledby="how">
          <h2 id="how" className="text-center text-[28px] font-extrabold tracking-tight sm:text-[34px]">
            Live in three steps
          </h2>
          <ol className="mt-10 grid gap-5 md:grid-cols-3">
            {[
              { icon: KeyRound, title: "Create a free account", body: "Sign up, open Developers and create a sandbox key. No card needed." },
              { icon: Rocket, title: "Build and test", body: "Call any API in sandbox. Nothing is charged or sent while you test." },
              { icon: Wallet, title: "Go live", body: "Pick a plan, top up your wallet if you need SMS or KYC, and switch to a live key." },
            ].map(({ icon: Icon, title, body }, i) => (
              <li key={title} className="rounded-2xl border border-border bg-surface p-6">
                <div className="flex items-center gap-3">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-accent text-[14px] font-bold text-white">{i + 1}</span>
                  <Icon size={20} className="text-accent" aria-hidden="true" />
                </div>
                <div className="mt-4 text-[16px] font-bold">{title}</div>
                <p className="mt-1.5 text-[14px] text-text-2">{body}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* Pricing */}
        <section id="pricing" className="scroll-mt-20 border-y border-border bg-surface-2" aria-labelledby="pricing-title">
          <div className="mx-auto max-w-7xl px-5 py-20 sm:px-8">
            <h2 id="pricing-title" className="text-center text-[30px] font-extrabold tracking-tight sm:text-[38px]">
              Simple pricing in naira
            </h2>
            <p className="mx-auto mt-3 max-w-2xl text-center text-[16px] text-text-2">
              A monthly plan covers calls to every API. SMS, bills, identity checks and shipping are pay-as-you-go from a prepaid wallet.
            </p>
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {API_PLANS.map((p) => (
                <div key={p.key} className={`flex flex-col rounded-2xl border bg-surface p-6 ${p.highlight ? "border-accent shadow-[var(--shadow)]" : "border-border"}`}>
                  <div className="flex items-center justify-between">
                    <div className="text-[16px] font-bold">{p.name}</div>
                    {p.highlight && <span className="rounded-full bg-accent-weak px-2 py-0.5 text-[11px] font-bold text-accent-text">Most popular</span>}
                  </div>
                  <div className="mt-3 text-[32px] font-extrabold">
                    {p.priceMonthly ? naira(p.priceMonthly) : "Free"}
                    {p.priceMonthly > 0 && <span className="text-[14px] font-medium text-muted">/month</span>}
                  </div>
                  <ul className="mt-4 flex flex-1 flex-col gap-2 text-[14px] text-text-2">
                    <li>{p.monthlyCalls.toLocaleString()} API calls a month</li>
                    <li>{p.ratePerMinute.toLocaleString()} requests a minute</li>
                    <li>{p.support} support</li>
                    <li>All {SERVICES.length} APIs + free sandbox</li>
                  </ul>
                  <Link href="/signup" className={`mt-6 flex h-11 items-center justify-center rounded-[10px] text-[14px] font-semibold ${p.highlight ? "bg-accent text-white" : "border border-border hover:bg-hover"}`}>
                    {p.priceMonthly ? `Choose ${p.name}` : "Start free"}
                  </Link>
                </div>
              ))}
            </div>
            <p className="mt-6 text-center text-[13px] text-muted">
              Payment Gateway: {PAYMENT_FEE.percent}% per successful payment (max {naira(PAYMENT_FEE.capNaira)}) plus Paystack&apos;s standard fee. Full per-use prices are in the{" "}
              <Link href="/api-docs" className="font-semibold text-accent-text">
                API reference
              </Link>
              .
            </p>
          </div>
        </section>

        {/* FAQ */}
        <section className="mx-auto max-w-3xl px-5 py-20 sm:px-8" aria-labelledby="faq-title">
          <h2 id="faq-title" className="text-center text-[28px] font-extrabold tracking-tight sm:text-[34px]">
            Questions, answered
          </h2>
          <div className="mt-10 flex flex-col gap-3">
            {FAQS.map((f) => (
              <details key={f.q} className="group rounded-xl border border-border bg-surface px-5 py-4 [&_summary::-webkit-details-marker]:hidden">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[15px] font-semibold">
                  {f.q}
                  <span className="text-[20px] leading-none text-muted transition-transform group-open:rotate-45" aria-hidden="true">
                    +
                  </span>
                </summary>
                <p className="mt-3 text-[14.5px] leading-relaxed text-text-2">{f.a}</p>
              </details>
            ))}
          </div>
          <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
        </section>

        {/* Final CTA */}
        <section className="px-5 pb-24 sm:px-8">
          <div
            className="mx-auto max-w-5xl rounded-3xl px-6 py-14 text-center text-white shadow-[var(--shadow-lg)] sm:px-12"
            style={{ backgroundImage: "linear-gradient(120deg, var(--teal), var(--accent))" }}
          >
            <Building2 size={30} className="mx-auto opacity-90" aria-hidden="true" />
            <h2 className="mt-4 text-[28px] font-extrabold tracking-tight sm:text-[36px]">Start building today, free</h2>
            <p className="mx-auto mt-3 max-w-xl text-[16px] text-white/90">
              Create an account in a minute, grab a sandbox key and make your first call before you spend a kobo.
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Link href="/signup" className="inline-flex h-12 items-center gap-2 rounded-[10px] bg-white px-6 text-[15px] font-semibold text-[#0b1220] hover:bg-white/90">
                Create free account <ArrowRight size={17} aria-hidden="true" />
              </Link>
              <Link href="/api-docs" className="inline-flex h-12 items-center rounded-[10px] border border-white/40 px-6 text-[15px] font-semibold text-white hover:bg-white/10">
                Read the docs
              </Link>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
