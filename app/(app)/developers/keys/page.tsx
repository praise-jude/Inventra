import { listApiKeys } from "@/lib/actions/api-keys";
import { canUseApi } from "@/lib/entitlements";
import { ApiKeysClient } from "@/components/developers/ApiKeysClient";

export default async function DeveloperKeysPage() {
  const [keys, canUseCoreData] = await Promise.all([listApiKeys(), canUseApi()]);
  return (
    <div className="max-w-[820px]">
      <div className="mb-4 text-[13px] text-text-2">
        Each key unlocks only the APIs you pick. Send it as <code className="font-mono text-[12px]">Authorization: Bearer &lt;key&gt;</code> from your server. Never put a key in a website or mobile app where customers can see it.
      </div>
      <ApiKeysClient initialKeys={keys} canUseCoreData={canUseCoreData} />
    </div>
  );
}
