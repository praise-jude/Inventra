"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { requirePlatformAdmin } from "@/lib/queries/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { userError } from "@/lib/user-error";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_TEXT_LENGTH = 500;

export interface UpdateSupportSettingsInput {
  whatsappNumber: string;
  whatsappMessage: string;
  businessHours: string;
  supportEmail: string;
  averageResponse: string;
  whatsappEnabled: boolean;
  widgetEnabled: boolean;
}

// React already escapes everything it renders (no dangerouslySetInnerHTML
// is used anywhere this data flows to), so the real risk here isn't
// stored-XSS in the rendered widget — it's a length-unbounded field ending
// up in the database, or a malformed value breaking the wa.me link. This
// trims and caps length rather than stripping characters, since business
// hours / messages are meant to contain arbitrary punctuation.
function sanitizeText(value: string, maxLength = MAX_TEXT_LENGTH): string {
  return value.trim().slice(0, maxLength);
}

export async function updateSupportSettings(input: UpdateSupportSettingsInput): Promise<void> {
  await requirePlatformAdmin();

  const supportEmail = sanitizeText(input.supportEmail, 254);
  if (supportEmail && !EMAIL_RE.test(supportEmail)) {
    throw userError("Enter a valid support email address.");
  }

  const whatsappDigits = input.whatsappNumber.replace(/\D/g, "");
  if (input.whatsappEnabled && (whatsappDigits.length < 8 || whatsappDigits.length > 15)) {
    throw userError("Enter a valid WhatsApp number (country code + number, digits only).");
  }

  const admin = createAdminClient();
  const { data: existing } = await admin.from("support_settings").select("id").single();
  if (!existing) throw userError("Support settings row not found.");

  const { error } = await admin
    .from("support_settings")
    .update({
      whatsapp_number: whatsappDigits,
      whatsapp_message: sanitizeText(input.whatsappMessage, 1000),
      business_hours: sanitizeText(input.businessHours, 200),
      support_email: supportEmail,
      average_response: sanitizeText(input.averageResponse, 100),
      whatsapp_enabled: input.whatsappEnabled,
      widget_enabled: input.widgetEnabled,
      updated_at: new Date().toISOString(),
    })
    .eq("id", existing.id);
  if (error) {
    console.error("[Inventra] updateSupportSettings failed:", error);
    throw userError("Could not save support settings.");
  }

  // Every page reads these settings via the root layout, cached up to 60s
  // (see lib/queries/support-settings.ts) — bust that cache right away so an
  // admin's change is visible immediately instead of waiting it out. Next 16
  // requires a cacheLife profile as revalidateTag's 2nd argument; "seconds"
  // (the shortest built-in profile) keeps this effectively instant while
  // still pairing with unstable_cache's tag option the documented way.
  revalidateTag("support-settings", "seconds");
  revalidatePath("/", "layout");
}
