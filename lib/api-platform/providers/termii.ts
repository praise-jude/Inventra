import "server-only";
import { upstreamError } from "@/lib/api-platform/types";

// Termii — Nigerian SMS gateway. The DND channel delivers transactional
// messages to numbers on Do-Not-Disturb, which most Nigerian lines are.
// Each Termii account has its own base URL on the dashboard; the default
// below is the documented shared host.

export function termiiConfigured(): boolean {
  return !!process.env.TERMII_API_KEY;
}

export function smsSegments(message: string): number {
  // GSM-7 fits 160 chars (153 per part when concatenated); anything outside
  // it forces UCS-2 at 70 (67 per part).
  const gsm = /^[\x20-\x7E\n\r£¥èéùìòÇØøÅå_ÆæßÉ¡ÄÖÑÜ§¿äöñüà€^{}\\[~\]|]*$/.test(message);
  const single = gsm ? 160 : 70;
  const multi = gsm ? 153 : 67;
  return message.length <= single ? 1 : Math.ceil(message.length / multi);
}

// The code is read aloud to the phone number, for lines where SMS is slow.
export async function sendVoiceOtp(phone: string, code: string): Promise<{ messageId: string | null }> {
  const base = process.env.TERMII_BASE_URL || "https://api.ng.termii.com";
  const res = await fetch(`${base}/api/sms/otp/send/voice`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_key: process.env.TERMII_API_KEY, phone_number: phone, code }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || (body?.code && body.code !== "ok")) {
    throw upstreamError(body?.message ?? `Voice provider error (${res.status}).`, { provider: "termii", status: res.status });
  }
  return { messageId: body?.message_id ? String(body.message_id) : null };
}

export async function sendSms(input: { to: string[]; message: string; senderId?: string }): Promise<{ messageId: string | null }> {
  const base = process.env.TERMII_BASE_URL || "https://api.ng.termii.com";
  const res = await fetch(`${base}/api/sms/send`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      api_key: process.env.TERMII_API_KEY,
      to: input.to.length === 1 ? input.to[0] : input.to,
      from: input.senderId || process.env.TERMII_SENDER_ID || "Inventra",
      sms: input.message,
      type: "plain",
      channel: "dnd",
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || (body?.code && body.code !== "ok")) {
    throw upstreamError(body?.message ?? `SMS provider error (${res.status}).`, { provider: "termii", status: res.status });
  }
  return { messageId: body?.message_id_str ?? (body?.message_id ? String(body.message_id) : null) };
}
