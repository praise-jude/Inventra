import Link from "next/link";
import {
  ArrowRight,
  Bell,
  Bot,
  Code2,
  CreditCard,
  Fingerprint,
  Globe2,
  Image as ImageIcon,
  MapPin,
  MessageCircle,
  MessageSquare,
  ShieldAlert,
  Truck,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { SERVICES, serviceByKey, type ServiceKey } from "@/lib/api-platform/catalog";
import { PAYMENT_FEE, SANDBOX_LIMITS, WALLET_PRICES } from "@/lib/api-platform/plans";
import { isLive } from "@/lib/api-platform/availability";
import { MotionSection } from "./MotionSection";

const SHOWCASE: { key: ServiceKey; icon: LucideIcon; price: string }[] = [
  { key: "bills", icon: Zap, price: `Face value + ₦${WALLET_PRICES.bill_service_fee} on power and TV` },
  { key: "payments", icon: CreditCard, price: `${PAYMENT_FEE.percent}% per payment` },
  { key: "identity", icon: Fingerprint, price: `From ₦${WALLET_PRICES.kyc_bank_account} per check` },
  { key: "notifications", icon: MessageSquare, price: `SMS ₦${WALLET_PRICES.sms_segment} · OTP ₦${WALLET_PRICES.otp_sms}` },
  { key: "whatsapp", icon: MessageCircle, price: `₦${WALLET_PRICES.whatsapp_message} per message` },
  { key: "ai", icon: Bot, price: `₦${WALLET_PRICES.ai_task} per task` },
  { key: "maps", icon: MapPin, price: `₦${WALLET_PRICES.maps_request} per request` },
  { key: "media", icon: ImageIcon, price: `₦${WALLET_PRICES.media_upload} per upload` },
  { key: "push", icon: Bell, price: `₦${WALLET_PRICES.push_device.toFixed(2)} per device` },
  { key: "fx", icon: Globe2, price: "Included in every plan" },
  { key: "shipping", icon: Truck, price: `Courier rate + ₦${WALLET_PRICES.shipping_label_fee}` },
  { key: "fraud", icon: ShieldAlert, price: "Included in every plan" },
];

export function ApiShowcase() {
  return (
    <section id="apis" className="scroll-mt-20 py-24" aria-labelledby="apis-title">
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <MotionSection className="mx-auto max-w-2xl text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3.5 py-1.5 text-[12.5px] font-semibold text-accent-text">
            <Code2 size={13} aria-hidden="true" /> For developers
          </span>
          <h2 id="apis-title" className="mt-5 text-[32px] font-extrabold tracking-tight text-text sm:text-[40px]">
            {SERVICES.length} APIs, one key, one naira bill
          </h2>
          <p className="mt-4 text-[16px] leading-relaxed text-text-2">
            Add bills, identity checks, messaging and AI to your own app. Test every API free in the sandbox with {SANDBOX_LIMITS.monthlyCalls.toLocaleString()} calls a month.
          </p>
        </MotionSection>

        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {SHOWCASE.map(({ key, icon: Icon, price }) => {
            const info = serviceByKey(key)!;
            return (
              <Link
                key={key}
                href={`/api-platform#${key}`}
                className="group flex flex-col rounded-2xl border border-border bg-surface p-5 transition-shadow hover:shadow-[var(--shadow)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-accent-weak text-accent-text">
                    <Icon size={18} aria-hidden="true" />
                  </span>
                  <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${isLive(key) ? "bg-accent-weak text-accent-text" : "bg-amber-weak text-amber"}`}>
                    {isLive(key) ? "Free sandbox" : "Sandbox · Early access"}
                  </span>
                </div>
                <h3 className="mt-3.5 text-[15px] font-bold text-text">{info.name}</h3>
                <p className="mt-1.5 flex-1 text-[13px] leading-relaxed text-text-2">{info.tagline}</p>
                <div className="mt-4 border-t border-border-2 pt-3 text-[12.5px] font-semibold text-text">{price}</div>
              </Link>
            );
          })}
        </div>

        <div className="mt-10 flex flex-wrap justify-center gap-3">
          <Link href="/api-platform" className="inline-flex h-12 items-center gap-2 rounded-[10px] bg-accent px-6 text-[15px] font-semibold text-white shadow-[var(--shadow)] hover:brightness-[1.06]">
            See all {SERVICES.length} APIs <ArrowRight size={17} aria-hidden="true" />
          </Link>
          <Link href="/api-docs" className="inline-flex h-12 items-center rounded-[10px] border border-border bg-surface px-6 text-[15px] font-semibold text-text hover:bg-hover">
            Read the docs
          </Link>
        </div>
      </div>
    </section>
  );
}
