import { requireAdminProfile } from "@/lib/queries/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { getPayCode, getPaymentsBoard, getTransferAccount } from "@/lib/actions/transfers";
import { TransfersClient } from "@/components/transfers/TransfersClient";

export const metadata = { title: "Payments received" };

export default async function TransfersPage() {
  const { org } = await requireAdminProfile();
  const [account, board, payCode, { data: store }] = await Promise.all([
    getTransferAccount(),
    getPaymentsBoard(),
    getPayCode(),
    createAdminClient().from("storefronts").select("subaccount_code, bank_name, account_number_masked").eq("org_id", org.id).maybeSingle(),
  ]);

  return (
    <div className="max-w-[960px] animate-fade-up">
      <div className="mb-[18px]">
        <div className="text-[22px] font-bold tracking-tight">Payments received</div>
        <div className="mt-[3px] text-text-2">Every transfer into your account number and every QR code payment, confirmed by the bank and shown the moment it lands.</div>
      </div>
      <TransfersClient
        orgId={org.id}
        account={account}
        board={board}
        payCode={payCode}
        shopName={org.name}
        settlementBank={store?.subaccount_code ? `${store.bank_name ?? "Your bank"} ${store.account_number_masked ?? ""}`.trim() : null}
      />
    </div>
  );
}
