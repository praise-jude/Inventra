import Link from "next/link";
import { verifyApiPayment } from "@/lib/actions/api-platform";

// Paystack redirects here after an API plan or wallet checkout. The
// verification below asks Paystack directly; the webhook applies the same
// payment independently, and whichever runs first wins (idempotent).
export default async function DeveloperBillingCallbackPage({ searchParams }: { searchParams: Promise<{ reference?: string }> }) {
  const { reference } = await searchParams;
  const result = reference ? await verifyApiPayment(reference) : { status: "unknown" as const };
  const kind = "kind" in result ? result.kind : undefined;

  const copy =
    result.status === "success"
      ? { title: kind === "topup" ? "Wallet topped up" : "Plan activated", body: kind === "topup" ? "Your new balance is ready to use." : "Your new limits apply immediately.", tone: "text-green" }
      : result.status === "pending"
        ? { title: "Payment processing", body: "We'll update your account as soon as Paystack confirms it, usually within a minute.", tone: "text-amber" }
        : result.status === "failed"
          ? { title: "Payment not completed", body: "You haven't been charged. You can try again.", tone: "text-red" }
          : { title: "We couldn't find that payment", body: "If you were charged, contact support with your Paystack receipt.", tone: "text-red" };

  return (
    <div className="mx-auto max-w-[440px] rounded-2xl border border-border bg-surface p-8 text-center shadow-[var(--shadow-sm)]">
      <div className={`text-[20px] font-bold ${copy.tone}`}>{copy.title}</div>
      <p className="mt-2 text-[13.5px] text-text-2">{copy.body}</p>
      <Link href="/developers/billing" className="mt-5 inline-flex h-10 items-center rounded-[9px] bg-accent px-4 text-[13.5px] font-semibold text-white">
        Back to plan &amp; wallet
      </Link>
    </div>
  );
}
