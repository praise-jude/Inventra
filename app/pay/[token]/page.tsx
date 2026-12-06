import type { Metadata } from "next";
import { createAdminClient } from "@/lib/supabase/admin";
import { paystackKeyFor, verifyTransaction } from "@/lib/api-platform/providers/paystack-api";
import { applyDebtPayment } from "@/lib/debt-reminders";
import { formatMoney } from "@/lib/currency";
import { DebtPayForm } from "@/components/pay/DebtPayForm";

export const metadata: Metadata = { title: "Pay your balance", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function PayDebtPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ reference?: string }> }) {
  const { token } = await params;
  const { reference } = await searchParams;
  const admin = createAdminClient();
  const valid = /^[a-f0-9]{36}$/.test(token);
  const { data: debtor } = valid
    ? await admin.from("debtors").select("id, org_id, customer_name, amount_owed, status").eq("pay_token", token).maybeSingle()
    : { data: null };

  if (!debtor) {
    return (
      <Shell>
        <h1 className="text-[20px] font-bold">Link not found</h1>
        <p className="mt-2 text-text-2">This payment link isn&apos;t valid. Please ask the business for a new one.</p>
      </Shell>
    );
  }

  // Back from Paystack: confirm with Paystack directly (never trust the URL).
  let justPaid = false;
  if (reference && /^DEBT-[A-F0-9]{16}$/.test(reference)) {
    const { data: row } = await admin.from("debt_online_payments").select("debtor_id, status").eq("reference", reference).maybeSingle();
    if (row && row.debtor_id === debtor.id) {
      if (row.status === "paid") justPaid = true;
      else {
        const key = paystackKeyFor("live");
        const tx = key ? await verifyTransaction(key, reference).catch(() => null) : null;
        if (tx?.status === "success") justPaid = (await applyDebtPayment(admin, reference, tx.amount)) || true;
      }
    }
  }

  const [{ data: org }, { data: store }, { data: fresh }] = await Promise.all([
    admin.from("organizations").select("name, currency").eq("id", debtor.org_id).single(),
    admin.from("storefronts").select("subaccount_code").eq("org_id", debtor.org_id).maybeSingle(),
    admin.from("debtors").select("amount_owed").eq("id", debtor.id).single(),
  ]);
  const owed = Number(fresh?.amount_owed ?? debtor.amount_owed);
  const currency = org?.currency ?? "NGN";

  return (
    <Shell>
      <div className="text-[12px] font-bold uppercase tracking-wide text-text-2">{org?.name ?? "Business"}</div>
      {justPaid && (
        <p role="status" className="mt-3 rounded-xl bg-green-weak px-3 py-2.5 text-[14px] font-semibold text-green">
          ✓ Payment received. Thank you! The business has been notified.
        </p>
      )}
      {owed <= 0 || debtor.status === "cancelled" ? (
        <>
          <h1 className="mt-2 text-[22px] font-bold">Nothing left to pay</h1>
          <p className="mt-1 text-text-2">Your balance with {org?.name ?? "this business"} is fully settled.</p>
        </>
      ) : (
        <>
          <h1 className="mt-2 text-[15px] font-semibold text-text-2">Hello {debtor.customer_name.split(" ")[0]}, your balance is</h1>
          <div className="mt-1 font-mono text-[34px] font-extrabold tracking-tight">{formatMoney(owed, currency)}</div>
          {store?.subaccount_code ? (
            <DebtPayForm token={token} owed={owed} currency={currency} />
          ) : (
            <p className="mt-4 text-[14px] text-text-2">This business doesn&apos;t take online payments yet. Please pay them directly.</p>
          )}
        </>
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
