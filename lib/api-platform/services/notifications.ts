import "server-only";
import crypto from "node:crypto";
import { Resend } from "resend";
import { ApiError, notFound, validationError, type ApiContext, type ServiceModule } from "@/lib/api-platform/types";
import { isEmail, isUuid, normalizePhone, num, oneOf, pagination, reqStr, str } from "@/lib/api-platform/validate";
import { WALLET_PRICES } from "@/lib/api-platform/plans";
import { sendSms, sendVoiceOtp, smsSegments, termiiConfigured } from "@/lib/api-platform/providers/termii";
import { africasTalkingConfigured, sendAfricasTalkingSms } from "@/lib/api-platform/providers/africas-talking";

const MAX_RECIPIENTS = 100;

function recipients(raw: unknown, kind: "phone" | "email"): string[] {
  const list = (Array.isArray(raw) ? raw : [raw]).filter((v) => v !== undefined && v !== null && v !== "");
  if (list.length === 0) throw validationError("'to' is required.");
  if (list.length > MAX_RECIPIENTS) throw validationError(`'to' accepts at most ${MAX_RECIPIENTS} recipients.`);
  const out = list.map((v, i) => {
    const s = String(v).trim();
    if (kind === "email") {
      if (!isEmail(s)) throw validationError(`'to[${i}]' is not a valid email address.`);
      return s.toLowerCase();
    }
    const p = normalizePhone(s);
    if (!p) throw validationError(`'to[${i}]' is not a valid phone number.`);
    return p;
  });
  return [...new Set(out)];
}

export async function logMessages(ctx: ApiContext, rows: Record<string, unknown>[]) {
  const { error } = await ctx.admin.from("notification_messages").insert(rows.map((r) => ({ org_id: ctx.orgId, environment: ctx.environment, ...r })));
  if (error) console.error("[Inventra] notification log insert failed:", error);
}

function emailFrom(fromName?: string) {
  const address = process.env.API_NOTIFICATIONS_FROM_EMAIL || process.env.RESEND_FROM_EMAIL || "notifications@royalinventra.com.ng";
  const name = (fromName ?? "").replace(/[<>"\r\n]/g, "").trim();
  return name ? `${name} <${address}>` : address;
}

// A clear refusal from the main route moves to the backup. A timeout doesn't:
// that message may still arrive, and the backup would send it twice.
async function sendWithBackup(input: { to: string[]; message: string; senderId?: string }) {
  if (!termiiConfigured()) return { ...(await sendAfricasTalkingSms(input)), provider: "africastalking" };
  try {
    return { ...(await sendSms(input)), provider: "termii" };
  } catch (err) {
    if (!(err instanceof ApiError) || !africasTalkingConfigured()) throw err;
    console.error("[Inventra] Termii refused an SMS; using the backup route:", err.message);
    return { ...(await sendAfricasTalkingSms(input)), provider: "africastalking" };
  }
}

async function deliverVoiceOtp(ctx: ApiContext, to: string, code: string) {
  if (ctx.sandbox) {
    await logMessages(ctx, [{ channel: "voice", recipient: to, status: "simulated", provider: "sandbox", cost: 0 }]);
    return { status: "simulated", cost: 0 };
  }
  if (!termiiConfigured()) throw new ApiError(503, "provider_not_configured", "Voice calls are not available yet. Contact support.");
  const cost = await ctx.charge("otp_voice", 1, "Voice OTP");
  try {
    const { messageId } = await sendVoiceOtp(to, code);
    await logMessages(ctx, [{ channel: "voice", recipient: to, status: "sent", provider: "termii", provider_message_id: messageId, cost }]);
    return { status: "sent", cost };
  } catch (err) {
    await ctx.refund(cost, "Voice OTP failed — refunded");
    await logMessages(ctx, [{ channel: "voice", recipient: to, status: "failed", provider: "termii", cost: 0, error: err instanceof Error ? err.message : String(err) }]);
    throw err;
  }
}

async function deliverSms(ctx: ApiContext, to: string[], message: string, senderId: string | undefined, priceKey: "sms_segment" | "otp_sms") {
  const segments = smsSegments(message);
  const units = priceKey === "sms_segment" ? segments * to.length : to.length;
  if (ctx.sandbox) {
    await logMessages(ctx, to.map((r) => ({ channel: "sms", recipient: r, status: "simulated", provider: "sandbox", segments, cost: 0 })));
    return { status: "simulated", recipients: to.length, segments, cost: 0 };
  }
  if (!termiiConfigured() && !africasTalkingConfigured()) throw new ApiError(503, "provider_not_configured", "SMS is not available yet. Contact support.");
  const cost = await ctx.charge(priceKey, units, `SMS to ${to.length} recipient(s)`);
  try {
    const { messageId, provider } = await sendWithBackup({ to, message, senderId });
    await logMessages(ctx, to.map((r) => ({ channel: "sms", recipient: r, status: "sent", provider, provider_message_id: messageId, segments, cost: cost / to.length })));
    return { status: "sent", recipients: to.length, segments, cost, messageId };
  } catch (err) {
    await ctx.refund(cost, "SMS failed — refunded");
    await logMessages(ctx, to.map((r) => ({ channel: "sms", recipient: r, status: "failed", provider: "termii", segments, cost: 0, error: err instanceof Error ? err.message : String(err) })));
    throw err;
  }
}

async function deliverEmail(ctx: ApiContext, to: string[], subject: string, html: string | undefined, text: string | undefined, fromName: string | undefined, replyTo: string | undefined, priceKey: "email" | "otp_email") {
  if (ctx.sandbox) {
    await logMessages(ctx, to.map((r) => ({ channel: "email", recipient: r, subject, status: "simulated", provider: "sandbox", cost: 0 })));
    return { status: "simulated", recipients: to.length, cost: 0 };
  }
  if (!process.env.RESEND_API_KEY) throw new ApiError(503, "provider_not_configured", "Email is not available yet. Contact support.");
  const cost = await ctx.charge(priceKey, to.length, `Email to ${to.length} recipient(s)`);
  const resend = new Resend(process.env.RESEND_API_KEY);
  // One message per recipient so addresses aren't exposed to each other.
  const results = await Promise.all(
    to.map(async (r) => {
      const { data, error } = await resend.emails.send({
        from: emailFrom(fromName),
        to: r,
        subject,
        ...(html ? { html } : { text: text ?? "" }),
        ...(replyTo ? { replyTo } : {}),
      });
      return { recipient: r, id: data?.id ?? null, error: error?.message ?? null };
    }),
  );
  const failed = results.filter((r) => r.error);
  if (failed.length) await ctx.refund((cost / to.length) * failed.length, `${failed.length} email(s) failed — refunded`);
  await logMessages(
    ctx,
    results.map((r) => ({ channel: "email", recipient: r.recipient, subject, status: r.error ? "failed" : "sent", provider: "resend", provider_message_id: r.id, cost: r.error ? 0 : cost / to.length, error: r.error })),
  );
  if (failed.length === to.length) throw new ApiError(502, "upstream_error", `Email could not be sent: ${failed[0].error}`);
  return { status: failed.length ? "partial" : "sent", recipients: to.length, sent: to.length - failed.length, failed: failed.map((f) => ({ recipient: f.recipient, error: f.error })), cost: Math.round((cost / to.length) * (to.length - failed.length) * 100) / 100 };
}

const hashCode = (id: string, code: string) => crypto.createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY ?? "otp").update(`${id}:${code}`).digest("hex");

export const notificationsService: ServiceModule = {
  key: "notifications",
  routes: [
    {
      method: "POST",
      path: "/sms",
      summary: "Send an SMS",
      description: "Transactional (DND) route. Charged per 160-character page per recipient. Up to 100 recipients.",
      cost: `₦${WALLET_PRICES.sms_segment} per page per recipient`,
      body: { to: ["08031234567"], message: "Your order #8812 has shipped. Track: https://…", senderId: "MyShop" },
      async handler(ctx) {
        const body = await ctx.json();
        const to = recipients(body.to, "phone");
        const message = reqStr(body, "message", { max: 918 });
        const senderId = str(body, "senderId", { max: 11 });
        if (senderId && !/^[A-Za-z0-9 ]{3,11}$/.test(senderId)) throw validationError("'senderId' must be 3–11 letters/numbers (and be registered with us).");
        return deliverSms(ctx, to, message, senderId, "sms_segment");
      },
    },
    {
      method: "POST",
      path: "/email",
      summary: "Send an email",
      description: "Sent from Inventra's verified domain with your business name as the sender name. Up to 100 recipients (each gets their own copy).",
      cost: `₦${WALLET_PRICES.email} per recipient`,
      body: { to: ["customer@example.com"], subject: "Your receipt", html: "<p>Thanks for shopping with us!</p>", fromName: "Ada's Fabrics", replyTo: "hello@adasfabrics.ng" },
      async handler(ctx) {
        const body = await ctx.json();
        const to = recipients(body.to, "email");
        const subject = reqStr(body, "subject", { max: 200 });
        const html = str(body, "html", { max: 200_000 });
        const text = str(body, "text", { max: 50_000 });
        if (!html && !text) throw validationError("Send 'html' or 'text'.");
        const replyTo = str(body, "replyTo", { max: 254 });
        if (replyTo && !isEmail(replyTo)) throw validationError("'replyTo' must be an email address.");
        return deliverEmail(ctx, to, subject, html, text, str(body, "fromName", { max: 60 }), replyTo, "email");
      },
    },
    {
      method: "POST",
      path: "/otp",
      summary: "Create and send a one-time passcode",
      description: "Sends a numeric code by SMS, voice call or email. In sandbox the code is returned in the response so you can test without a phone.",
      cost: `₦${WALLET_PRICES.otp_sms} (SMS), ₦${WALLET_PRICES.otp_voice} (voice) or ₦${WALLET_PRICES.otp_email} (email)`,
      body: { channel: "sms", to: "08031234567", appName: "MyShop", length: 6, expiresInMinutes: 10 },
      response: { otpId: "uuid", expiresAt: "2026-10-15T12:10:00Z", channel: "sms" },
      async handler(ctx) {
        const body = await ctx.json();
        const channel = oneOf(body, "channel", ["sms", "voice", "email"] as const, "sms");
        const [to] = recipients(body.to, channel === "email" ? "email" : "phone");
        const length = num(body, "length", { min: 4, max: 8, int: true }) ?? 6;
        const minutes = num(body, "expiresInMinutes", { min: 1, max: 60, int: true }) ?? 10;
        const appName = (str(body, "appName", { max: 40 }) ?? "Your").replace(/[<>]/g, "");

        // Throttle: max 5 codes per recipient per 15 minutes.
        const { count } = await ctx.admin
          .from("notification_otps")
          .select("id", { count: "exact", head: true })
          .eq("org_id", ctx.orgId)
          .eq("environment", ctx.environment)
          .eq("recipient", to)
          .gte("created_at", new Date(Date.now() - 15 * 60_000).toISOString());
        if ((count ?? 0) >= 5) throw new ApiError(429, "otp_throttled", "Too many codes sent to this recipient. Try again in 15 minutes.");

        const code = Array.from(crypto.randomBytes(length), (b) => String(b % 10)).join("");
        const id = crypto.randomUUID();
        const expiresAt = new Date(Date.now() + minutes * 60_000).toISOString();
        const message = `${appName} verification code: ${code}. Expires in ${minutes} minutes. Do not share it with anyone.`;
        const delivery =
          channel === "voice"
            ? await deliverVoiceOtp(ctx, to, code)
            : channel === "sms"
            ? await deliverSms(ctx, [to], message, str(body, "senderId", { max: 11 }), "otp_sms")
            : await deliverEmail(ctx, [to], `${appName} verification code: ${code}`, `<p>Your ${appName} verification code is</p><p style="font-size:28px;font-weight:700;letter-spacing:4px">${code}</p><p>It expires in ${minutes} minutes. If you didn't request it, ignore this email.</p>`, undefined, appName, undefined, "otp_email");
        const { error } = await ctx.admin.from("notification_otps").insert({ id, org_id: ctx.orgId, environment: ctx.environment, recipient: to, code_hash: hashCode(id, code), expires_at: expiresAt });
        if (error) throw error;
        return { otpId: id, channel, recipient: to, expiresAt, delivery: delivery.status, ...(ctx.sandbox ? { code } : {}) };
      },
    },
    {
      method: "POST",
      path: "/otp/verify",
      summary: "Verify a one-time passcode",
      description: "Returns valid: true once; the code can't be reused. Locks after 5 wrong attempts.",
      body: { otpId: "uuid", code: "482913" },
      async handler(ctx) {
        const body = await ctx.json();
        const otpId = reqStr(body, "otpId", { max: 40 });
        const code = reqStr(body, "code", { max: 8 });
        if (!isUuid(otpId)) throw notFound("OTP");
        const { data: otp } = await ctx.admin
          .from("notification_otps")
          .select("id, code_hash, attempts, max_attempts, expires_at, verified_at")
          .eq("org_id", ctx.orgId)
          .eq("environment", ctx.environment)
          .eq("id", otpId)
          .maybeSingle();
        if (!otp) throw notFound("OTP");
        if (otp.verified_at) return { valid: false, reason: "already_used" };
        if (new Date(otp.expires_at).getTime() < Date.now()) return { valid: false, reason: "expired" };
        if (otp.attempts >= otp.max_attempts) return { valid: false, reason: "too_many_attempts" };
        const ok = crypto.timingSafeEqual(Buffer.from(hashCode(otp.id, code)), Buffer.from(otp.code_hash));
        if (!ok) {
          await ctx.admin.from("notification_otps").update({ attempts: otp.attempts + 1 }).eq("id", otp.id);
          return { valid: false, reason: "incorrect_code", attemptsRemaining: Math.max(0, otp.max_attempts - otp.attempts - 1) };
        }
        const { data: claimed } = await ctx.admin
          .from("notification_otps")
          .update({ verified_at: new Date().toISOString() })
          .eq("id", otp.id)
          .is("verified_at", null)
          .select("id")
          .maybeSingle();
        return claimed ? { valid: true } : { valid: false, reason: "already_used" };
      },
    },
    {
      method: "GET",
      path: "/messages",
      summary: "List sent messages",
      query: { channel: "sms | email | voice", status: "sent | failed | simulated", limit: "1–100", offset: "0+" },
      async handler(ctx) {
        const { limit, offset } = pagination(ctx.query);
        let q = ctx.admin
          .from("notification_messages")
          .select("id, channel, recipient, subject, status, provider_message_id, segments, cost, error, created_at", { count: "exact" })
          .eq("org_id", ctx.orgId)
          .eq("environment", ctx.environment)
          .order("created_at", { ascending: false })
          .range(offset, offset + limit - 1);
        const channel = ctx.query.get("channel");
        if (channel) q = q.eq("channel", channel);
        const status = ctx.query.get("status");
        if (status) q = q.eq("status", status);
        const { data, error, count } = await q;
        if (error) throw error;
        return {
          items: (data ?? []).map((m) => ({ id: m.id, channel: m.channel, recipient: m.recipient, subject: m.subject, status: m.status, providerMessageId: m.provider_message_id, segments: m.segments, cost: Number(m.cost), error: m.error, createdAt: m.created_at })),
          pagination: { limit, offset, total: count ?? 0 },
        };
      },
    },
  ],
};
