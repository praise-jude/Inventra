import { requireManagerProfile } from "@/lib/queries/session";
import { getReorderSuggestions } from "@/lib/actions/reorder";
import { ReorderClient } from "@/components/inventory/ReorderClient";

export default async function ReorderPage() {
  await requireManagerProfile();
  const { suppliers, warehouses } = await getReorderSuggestions();
  return <ReorderClient suppliers={suppliers} warehouses={warehouses} />;
}
