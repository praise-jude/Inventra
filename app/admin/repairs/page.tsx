import { AutoRepairClient } from "@/components/admin/AutoRepairClient";
import { readDoctorState, readDoctorSwitches } from "@/lib/doctor";

export const dynamic = "force-dynamic";

export default async function AdminRepairsPage() {
  const [state, switches] = await Promise.all([readDoctorState(), readDoctorSwitches()]);
  return <AutoRepairClient state={state} switches={switches} />;
}
