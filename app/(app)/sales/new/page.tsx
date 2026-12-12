import { getWarehouseOptions } from "@/lib/queries/products";
import { requireSalesProfile } from "@/lib/queries/session";
import { NewSaleForm } from "@/components/sales/NewSaleForm";
import { getTransferAccount, getPayCode, type TransferAccount } from "@/lib/actions/transfers";
import { isFeatureEnabled } from "@/lib/feature-flags-server";

// The shop's account number and pay-by-QR code for "Wait for payment".
async function tillPayment(): Promise<[TransferAccount | null, string | null]> {
  try {
    if (!(await isFeatureEnabled("module_bank_transfers"))) return [null, null];
    return await Promise.all([getTransferAccount(), getPayCode()]);
  } catch {
    return [null, null];
  }
}

export default async function NewSalePage() {
  const [warehouses, { profile, org }, [transferAccount, payCode]] = await Promise.all([getWarehouseOptions(), requireSalesProfile(), tillPayment()]);
  // Only Cashier can reach this page (requireSalesProfile redirects
  // Warehouse-role away) — lock the branch field to their assigned branch
  // so their sales are tagged correctly instead of leaving an easy-to-skip
  // optional dropdown. Untouched for Owner/Admin/Manager, who keep picking
  // freely as they do today.
  const lockedWarehouseId = profile.role === "cashier" ? profile.branch_id : null;

  return (
    <div>
      <div className="mb-[18px]">
        <div className="text-[22px] font-bold tracking-tight">New sale</div>
        <div className="mt-[3px] text-text-2">Record a transaction and update stock automatically.</div>
      </div>
      <NewSaleForm warehouses={warehouses} taxRate={Number(org.tax_rate)} lockedWarehouseId={lockedWarehouseId} transferAccount={transferAccount} payCode={payCode} userId={profile.id} />
    </div>
  );
}
