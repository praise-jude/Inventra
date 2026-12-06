import "server-only";
import { upstreamError } from "@/lib/api-platform/types";

// Africa's Talking — backup SMS route for when Termii refuses a message.

export function africasTalkingConfigured(): boolean {
  return !!(process.env.AFRICASTALKING_USERNAME && process.env.AFRICASTALKING_API_KEY);
}

export async function sendAfricasTalkingSms(input: { to: string[]; message: string }): Promise<{ messageId: string | null }> {
  const form = new URLSearchParams({
    username: process.env.AFRICASTALKING_USERNAME ?? "",
    to: input.to.map((n) => `+${n}`).join(","),
    message: input.message,
    bulkSMSMode: "1",
  });
  if (process.env.AFRICASTALKING_SENDER_ID) form.set("from", process.env.AFRICASTALKING_SENDER_ID);
  const res = await fetch("https://api.africastalking.com/version1/messaging", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json", apikey: process.env.AFRICASTALKING_API_KEY ?? "" },
    body: form,
    signal: AbortSignal.timeout(20_000),
  });
  const body = await res.json().catch(() => null);
  const recipients = (body?.SMSMessageData?.Recipients ?? []) as { messageId?: string; status?: string }[];
  if (res.status !== 201 || !recipients.some((r) => r.status === "Success")) {
    throw upstreamError(body?.SMSMessageData?.Message ?? `SMS provider error (${res.status}).`, { provider: "africastalking", status: res.status });
  }
  return { messageId: recipients.find((r) => r.status === "Success")?.messageId ?? null };
}
