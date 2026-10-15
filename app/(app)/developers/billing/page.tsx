import { requireAdminProfile } from "@/lib/queries/session";
import { getAccountSummary } from "@/lib/api-platform/account";
import { getWalletTransactions } from "@/lib/queries/api-platform";
import { BillingClient } from "@/components/developers/BillingClient";

export default async function DeveloperBillingPage() {
  const { org } = await requireAdminProfile();
  const [account, transactions] = await Promise.all([getAccountSummary(org.id), getWalletTransactions(org.id)]);
  return <BillingClient account={account} transactions={transactions} />;
}
