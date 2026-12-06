import { requireAdminProfile } from "@/lib/queries/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTransferAccount, listRecentTransfers } from "@/lib/actions/transfers";
import { TransfersClient } from "@/components/transfers/TransfersClient";

export default async function TransfersPage() {
  const { org } = await requireAdminProfile();
  const [account, transfers, { data: store }] = await Promise.all([
    getTransferAccount(),
    listRecentTransfers(),
    createAdminClient().from("storefronts").select("subaccount_code, bank_name, account_number_masked").eq("org_id", org.id).maybeSingle(),
  ]);

  return (
    <div className="max-w-[860px] animate-fade-up">
      <div className="mb-[18px]">
        <div className="text-[22px] font-bold tracking-tight">Bank transfers</div>
        <div className="mt-[3px] text-text-2">Your business account number. Transfers into it are confirmed automatically at the till: no more checking alerts.</div>
      </div>
      <TransfersClient
        account={account}
        transfers={transfers}
        settlementBank={store?.subaccount_code ? `${store.bank_name ?? "Your bank"} ${store.account_number_masked ?? ""}`.trim() : null}
      />
    </div>
  );
}
