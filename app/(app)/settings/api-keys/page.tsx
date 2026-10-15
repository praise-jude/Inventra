import { redirect } from "next/navigation";

// API keys moved to the Developers area alongside plans, wallet and logs.
export default function ApiKeysSettingsPage() {
  redirect("/developers/keys");
}
