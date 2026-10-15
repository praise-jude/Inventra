import type { Metadata } from "next";
import Link from "next/link";
import { Navbar } from "@/components/marketing/Navbar";
import { Footer } from "@/components/marketing/Footer";
import { SERVICES, SERVICE_CATEGORIES } from "@/lib/api-platform/catalog";
import { API_PLANS, PAYMENT_FEE, SANDBOX_LIMITS, WALLET_PRICES, WALLET_PRICE_LABELS, type WalletPriceKey } from "@/lib/api-platform/plans";

export const metadata: Metadata = {
  title: "API Platform — payments, shipping, SMS, KYC & more",
  description:
    "18 business APIs built for African commerce: Paystack payments, courier shipping, SMS/email/OTP, NIN/BVN/CAC verification, fraud detection, VAT, barcodes, inventory, CRM, loyalty and an AI support chatbot. Free sandbox.",
};

const naira = (n: number) => `₦${n.toLocaleString("en-NG")}`;
const bytes = (n: number) => (n >= 1024 ** 3 ? `${n / 1024 ** 3} GB` : `${Math.round(n / 1024 ** 2)} MB`);

export default function ApiPlatformPage() {
  return (
    <div className="min-h-screen bg-bg text-text">
      <Navbar />
      <main>
        <section className="mx-auto max-w-[1120px] px-4 pb-12 pt-28 text-center sm:px-6">
          <div className="mx-auto mb-4 inline-block rounded-full bg-accent-weak px-3 py-1 text-[12px] font-bold text-accent-text">Inventra API Platform</div>
          <h1 className="mx-auto max-w-[820px] text-[34px] font-extrabold leading-tight tracking-tight sm:text-[46px]">
            Every API your business needs, with one key and one bill.
          </h1>
          <p className="mx-auto mt-4 max-w-[640px] text-[16px] text-text-2">
            Collect payments, ship parcels, send SMS and OTPs, verify NIN, BVN and CAC, stop fraud, calculate VAT and run your inventory, all built for Nigeria and Africa and paid in naira.
          </p>
          <div className="mt-7 flex flex-wrap justify-center gap-3">
            <Link href="/signup" className="inline-flex h-11 items-center rounded-[10px] bg-accent px-5 text-[14px] font-semibold text-white shadow-[var(--shadow-sm)]">
              Get a free sandbox key
            </Link>
            <Link href="/api-docs" className="inline-flex h-11 items-center rounded-[10px] border border-border bg-surface px-5 text-[14px] font-semibold">
              Read the API reference
            </Link>
          </div>
          <div className="mt-4 text-[12.5px] text-muted">
            Sandbox is free forever: {SANDBOX_LIMITS.monthlyCalls.toLocaleString()} test calls a month, with no card required.
          </div>
        </section>

        <section className="mx-auto max-w-[1120px] px-4 pb-16 sm:px-6" aria-labelledby="catalog">
          <h2 id="catalog" className="mb-6 text-[24px] font-bold tracking-tight">
            18 APIs
          </h2>
          {SERVICE_CATEGORIES.map((cat) => (
            <div key={cat} className="mb-8">
              <h3 className="mb-3 text-[12px] font-bold uppercase tracking-[0.06em] text-muted">{cat}</h3>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {SERVICES.filter((s) => s.category === cat).map((s) => (
                  <div key={s.key} className="flex flex-col rounded-2xl border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
                    <div className="mb-2 flex items-center gap-2.5">
                      <span className="text-[22px]" aria-hidden="true">
                        {s.icon}
                      </span>
                      <span className="text-[15px] font-bold">{s.name}</span>
                    </div>
                    <p className="flex-1 text-[13.5px] text-text-2">{s.tagline}</p>
                    <div className="mt-3 border-t border-border-2 pt-3 text-[12px] text-muted">{s.billingNote}</div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </section>

        <section className="border-y border-border bg-surface-2" aria-labelledby="pricing">
          <div className="mx-auto max-w-[1120px] px-4 py-16 sm:px-6">
            <h2 id="pricing" className="text-[24px] font-bold tracking-tight">
              Simple pricing in naira
            </h2>
            <p className="mt-2 max-w-[640px] text-text-2">A monthly plan covers calls to every API. APIs that cost us per use (SMS, identity checks, shipping, AI) are paid from a prepaid wallet, so you only pay for what you send.</p>
            <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {API_PLANS.map((p) => (
                <div key={p.key} className={`rounded-2xl border bg-surface p-5 ${p.highlight ? "border-accent shadow-[var(--shadow)]" : "border-border"}`}>
                  <div className="flex items-center justify-between">
                    <div className="text-[15px] font-bold">{p.name}</div>
                    {p.highlight && <span className="rounded-full bg-accent-weak px-2 py-0.5 text-[11px] font-bold text-accent-text">Most popular</span>}
                  </div>
                  <div className="mt-2 text-[28px] font-extrabold">
                    {p.priceMonthly ? naira(p.priceMonthly) : "Free"}
                    {p.priceMonthly > 0 && <span className="text-[13px] font-medium text-muted">/month</span>}
                  </div>
                  <ul className="mt-3 space-y-1.5 text-[13px] text-text-2">
                    <li>{p.monthlyCalls.toLocaleString()} live API calls / month</li>
                    <li>{p.ratePerMinute.toLocaleString()} requests / minute</li>
                    <li>{bytes(p.storageBytes)} file storage</li>
                    <li>{p.support} support</li>
                  </ul>
                  <Link href="/signup" className={`mt-5 flex h-10 items-center justify-center rounded-[9px] text-[13.5px] font-semibold ${p.highlight ? "bg-accent text-white" : "border border-border"}`}>
                    {p.priceMonthly ? `Start with ${p.name}` : "Start free"}
                  </Link>
                </div>
              ))}
            </div>

            <div className="mt-10 grid gap-6 lg:grid-cols-2">
              <div>
                <h3 className="mb-3 text-[16px] font-bold">Pay-per-use (from your wallet)</h3>
                <table className="w-full overflow-hidden rounded-xl border border-border bg-surface text-[13px]">
                  <tbody>
                    {(Object.keys(WALLET_PRICES) as WalletPriceKey[]).map((k) => (
                      <tr key={k} className="border-t border-border-2 first:border-t-0">
                        <td className="px-4 py-2 text-text-2">{WALLET_PRICE_LABELS[k]}</td>
                        <td className="px-4 py-2 text-right font-mono">{naira(WALLET_PRICES[k])}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div>
                <h3 className="mb-3 text-[16px] font-bold">Payment Gateway</h3>
                <p className="text-[13.5px] text-text-2">
                  Collect card, bank transfer and USSD payments that settle straight to your own bank account. We take {PAYMENT_FEE.percent}% per successful payment, capped at {naira(PAYMENT_FEE.capNaira)}, on top of Paystack&apos;s standard processing fee. There&apos;s no monthly charge for it beyond your plan.
                </p>
                <h3 className="mb-3 mt-6 text-[16px] font-bold">Built for production</h3>
                <ul className="space-y-1.5 text-[13.5px] text-text-2">
                  <li>Separate sandbox and live keys, scoped to only the APIs you choose</li>
                  <li>Per-request logs, usage meters and rate-limit headers</li>
                  <li>Idempotent payments, loyalty points and order imports</li>
                  <li>Identity data minimised: we store match results, not ID details</li>
                </ul>
              </div>
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-[1120px] px-4 py-16 sm:px-6">
          <h2 className="text-[24px] font-bold tracking-tight">Live in five minutes</h2>
          <pre className="mt-5 overflow-x-auto rounded-2xl bg-[#0b1220] p-5 font-mono text-[12.5px] leading-relaxed text-[#dbe5ff]">
{`curl -X POST https://www.royalinventra.com.ng/api/v1/notifications/otp \\
  -H "Authorization: Bearer inv_test_••••••••" \\
  -H "Content-Type: application/json" \\
  -d '{"channel":"sms","to":"08031234567","appName":"MyShop"}'

{ "data": { "otpId": "6a1f…", "expiresAt": "2026-10-15T12:10:00Z", "code": "482913" },
  "meta": { "requestId": "req_9c2e…", "environment": "test" } }`}
          </pre>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link href="/signup" className="inline-flex h-11 items-center rounded-[10px] bg-accent px-5 text-[14px] font-semibold text-white">
              Create your account
            </Link>
            <Link href="/api-docs" className="inline-flex h-11 items-center rounded-[10px] border border-border bg-surface px-5 text-[14px] font-semibold">
              Browse every endpoint
            </Link>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
