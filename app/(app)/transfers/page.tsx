import { requireSalesProfile } from "@/lib/queries/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { getPayCode, getPaymentsBoard, getTransferAccount } from "@/lib/actions/transfers";
import { TransfersClient } from "@/components/transfers/TransfersClient";
import { isAdminRole } from "@/lib/roles";

export const metadata = { title: "Payments received" };

// Owners/admins: every branch (filter with ?branch=). Managers and cashiers:
// their own branch. Warehouse staff can't open it (requireSalesProfile).
export default async function TransfersPage({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
  const { profile, org } = await requireSalesProfile();
  const { branch } = await searchParams;
  const isAdmin = isAdminRole(profile.role);
  const [account, board, payCode, store] = await Promise.all([
    getTransferAccount(),
    getPaymentsBoard(branch ?? null),
    getPayCode(),
    isAdmin ? createAdminClient().from("storefronts").select("subaccount_code, bank_name, account_number_masked").eq("org_id", org.id).maybeSingle().then((r) => r.data) : Promise.resolve(null),
  ]);

  return (
    <div className="max-w-[1000px] animate-fade-up">
      <div className="mb-[18px]">
        <div className="text-[22px] font-bold tracking-tight">Payments received</div>
        <div className="mt-[3px] text-text-2">
          {board.scope.kind === "branch"
            ? `Transfers and QR code payments for ${board.scope.name}, confirmed by the bank and shown the moment they land.`
            : "Every transfer into your account number and every QR code payment, for all branches, confirmed by the bank and shown the moment it lands."}
        </div>
      </div>
      <TransfersClient
        orgId={org.id}
        isAdmin={isAdmin}
        account={account}
        board={board}
        payCode={payCode}
        shopName={org.name}
        settlementBank={store?.subaccount_code ? `${store.bank_name ?? "Your bank"} ${store.account_number_masked ?? ""}`.trim() : null}
      />
    </div>
  );
}
