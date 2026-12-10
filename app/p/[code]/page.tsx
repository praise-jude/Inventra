import type { Metadata } from "next";
import { createAdminClient } from "@/lib/supabase/admin";
import { paystackKeyFor, verifyTransaction } from "@/lib/api-platform/providers/paystack-api";
import { QR_PAYMENT_PURPOSE, recordQrPayment } from "@/lib/transfers";
import { formatMoney } from "@/lib/currency";
import { QrPayForm } from "@/components/pay/QrPayForm";

export const metadata: Metadata = { title: "Pay", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// What a customer sees after scanning a shop's QR code: the till's amount
// (or an amount box for the counter poster), "Pay now" by card/bank app/
// USSD, and the shop's account number for a plain transfer.
export default async function QrPayPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ w?: string; reference?: string }> }) {
  const { code } = await params;
  const { w, reference } = await searchParams;
  const admin = createAdminClient();
  const { data: store } = /^[a-f0-9]{18}$/.test(code)
    ? await admin.from("storefronts").select("org_id, subaccount_code").eq("pay_code", code).maybeSingle()
    : { data: null };

  if (!store) {
    return (
      <Shell>
        <h1 className="text-[20px] font-bold">Code not found</h1>
        <p className="mt-2 text-text-2">This payment code isn&apos;t valid. Please ask the business for a new one.</p>
      </Shell>
    );
  }

  const [{ data: org }, { data: account }] = await Promise.all([
    admin.from("organizations").select("name, currency").eq("id", store.org_id).single(),
    admin.from("transfer_accounts").select("account_number, account_name, bank_name").eq("org_id", store.org_id).eq("active", true).maybeSingle(),
  ]);
  const shop = org?.name ?? "this business";
  const currency = org?.currency ?? "NGN";

  // Back from Paystack: confirm with Paystack directly (never trust the URL).
  if (reference && /^QR-[A-F0-9]{16}$/.test(reference)) {
    const key = paystackKeyFor("live");
    const tx = key ? await verifyTransaction(key, reference).catch(() => null) : null;
    const meta = (tx as unknown as { metadata?: Record<string, unknown> } | null)?.metadata;
    if (tx?.status === "success" && meta?.purpose === QR_PAYMENT_PURPOSE && meta?.pay_code === code) {
      await recordQrPayment(admin, tx as unknown as Record<string, unknown>).catch((err) => console.error("[Inventra] QR return record failed:", reference, err));
      return (
        <Shell>
          <div className="text-center">
            <div className="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-full bg-green-weak text-[32px] text-green">✓</div>
            <h1 className="text-[22px] font-bold">Payment successful</h1>
            <div className="mt-1 font-mono text-[30px] font-extrabold">{formatMoney(tx.amount / 100, currency)}</div>
            <p className="mt-2 text-text-2">Paid to {shop}. You can show this screen to the cashier.</p>
            <p className="mt-1 text-[12px] text-muted">Reference {reference}</p>
          </div>
        </Shell>
      );
    }
    if (tx && tx.status !== "success") {
      return (
        <Shell>
          <h1 className="text-[20px] font-bold">Payment not completed</h1>
          <p className="mt-2 text-text-2">No money was taken. You can try again below.</p>
          <div className="mt-4">
            <QrPayForm code={code} currency={currency} fixedAmount={null} waitId={null} canPayOnline={!!store.subaccount_code} />
          </div>
        </Shell>
      );
    }
  }

  // From the till: the exact sale amount the cashier is waiting for.
  let fixedAmount: number | null = null;
  let waitId: string | null = null;
  let waitEnded = false;
  if (w && /^[0-9a-f-]{36}$/.test(w)) {
    const { data: wait } = await admin.from("transfer_waits").select("id, amount, status").eq("id", w).eq("org_id", store.org_id).maybeSingle();
    if (wait?.status === "waiting") {
      fixedAmount = Number(wait.amount);
      waitId = wait.id;
    } else waitEnded = true;
  }

  return (
    <Shell>
      <div className="text-[12px] font-bold uppercase tracking-wide text-text-2">Pay {shop}</div>
      {waitEnded && <p className="mt-2 rounded-lg bg-amber-weak px-3 py-2 text-[13px] text-text">This till request has ended. Enter the amount, or ask the cashier for a new code.</p>}
      {fixedAmount !== null && <div className="mt-1 font-mono text-[34px] font-extrabold tracking-tight">{formatMoney(fixedAmount, currency)}</div>}
      <QrPayForm code={code} currency={currency} fixedAmount={fixedAmount} waitId={waitId} canPayOnline={!!store.subaccount_code} />
      {account && (
        <div className="mt-5 rounded-xl border border-border bg-surface-2 p-4">
          <div className="text-[12px] font-semibold text-muted">Or transfer {fixedAmount !== null ? "exactly this amount " : ""}to</div>
          <div className="mt-0.5 font-mono text-[24px] font-bold tracking-[0.06em]">{account.account_number}</div>
          <div className="text-[13px] text-text-2">
            {account.bank_name} · {account.account_name}
          </div>
        </div>
      )}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-start justify-center bg-surface-2 px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-6 shadow-[var(--shadow-sm)]">
        {children}
        <p className="mt-6 text-center text-[11.5px] text-muted">Secure payment by Paystack · Powered by Royal Inventra</p>
      </div>
    </main>
  );
}
