import "server-only";
import crypto from "node:crypto";
import { ApiError, validationError, type ServiceModule } from "@/lib/api-platform/types";
import { WALLET_PRICES } from "@/lib/api-platform/plans";
import { arr, obj, oneOf, pagination, phone, reqStr, str } from "@/lib/api-platform/validate";
import { connectionFor, connectionRoutes } from "@/lib/api-platform/connections";
import { sendWhatsapp } from "@/lib/api-platform/providers/connected";
import { logMessages } from "@/lib/api-platform/services/notifications";

function messagePayload(body: Record<string, unknown>, to: string) {
  const type = oneOf(body, "type", ["text", "template"] as const, "text");
  if (type === "text") return { to, type, text: { body: reqStr(body, "text", { max: 4096 }), preview_url: false } };
  const template = obj(body, "template", { required: true });
  return {
    to,
    type,
    template: {
      name: reqStr(template, "name", { max: 512 }),
      language: { code: str(template, "language", { max: 15 }) ?? "en" },
      ...(template.components ? { components: arr(template, "components", { max: 10 }) } : {}),
    },
  };
}

export const whatsappService: ServiceModule = {
  key: "whatsapp",
  routes: [
    ...connectionRoutes({
      provider: "whatsapp",
      label: "WhatsApp Business",
      body: { phoneNumberId: "106540352242922", accessToken: "EAAG…" },
      read(body) {
        const phoneNumberId = reqStr(body, "phoneNumberId", { max: 40 });
        if (!/^\d+$/.test(phoneNumberId)) throw validationError("'phoneNumberId' is the numeric ID from your WhatsApp Manager, not your phone number.");
        return { credentials: { phoneNumberId, accessToken: reqStr(body, "accessToken", { min: 20, max: 1024 }) }, hint: `Number ID ${phoneNumberId}` };
      },
    }),
    {
      method: "POST",
      path: "/messages",
      summary: "Send a WhatsApp message",
      description:
        "Use an approved template to start a conversation. Plain text only reaches someone who messaged you in the last 24 hours (WhatsApp's rule). Sandbox: nothing is sent and any recipient works.",
      cost: `₦${WALLET_PRICES.whatsapp_message} per message`,
      body: { to: "08031234567", type: "template", template: { name: "order_shipped", language: "en", components: [{ type: "body", parameters: [{ type: "text", text: "#8812" }] }] } },
      async handler(ctx) {
        const body = await ctx.json();
        const to = phone(body, "to", { required: true })!;
        const payload = messagePayload(body, to);
        if (ctx.sandbox) {
          await logMessages(ctx, [{ channel: "whatsapp", recipient: to, status: "simulated", provider: "sandbox", cost: 0 }]);
          return { status: "simulated", to, messageId: `wamid.sandbox.${crypto.randomBytes(6).toString("hex")}`, cost: 0 };
        }
        const creds = await connectionFor(ctx, "whatsapp", "WhatsApp Business");
        const cost = await ctx.charge("whatsapp_message", 1, "WhatsApp message");
        try {
          const { messageId } = await sendWhatsapp(creds, payload);
          await logMessages(ctx, [{ channel: "whatsapp", recipient: to, status: "sent", provider: "whatsapp", provider_message_id: messageId, cost }]);
          return { status: "sent", to, messageId, cost };
        } catch (err) {
          await ctx.refund(cost, "WhatsApp message failed — refunded");
          await logMessages(ctx, [{ channel: "whatsapp", recipient: to, status: "failed", provider: "whatsapp", cost: 0, error: err instanceof Error ? err.message : String(err) }]);
          if (err instanceof ApiError) throw err;
          throw new ApiError(502, "upstream_error", "WhatsApp did not respond. You have not been charged.");
        }
      },
    },
    {
      method: "GET",
      path: "/messages",
      summary: "List sent WhatsApp messages",
      query: { limit: "1–100", offset: "0+" },
      async handler(ctx) {
        const { limit, offset } = pagination(ctx.query);
        const { data, error, count } = await ctx.admin
          .from("notification_messages")
          .select("id, recipient, status, provider_message_id, cost, error, created_at", { count: "exact" })
          .eq("org_id", ctx.orgId)
          .eq("environment", ctx.environment)
          .eq("channel", "whatsapp")
          .order("created_at", { ascending: false })
          .range(offset, offset + limit - 1);
        if (error) throw error;
        return {
          items: (data ?? []).map((m) => ({ id: m.id, to: m.recipient, status: m.status, messageId: m.provider_message_id, cost: Number(m.cost), error: m.error, createdAt: m.created_at })),
          pagination: { limit, offset, total: count ?? 0 },
        };
      },
    },
  ],
};
