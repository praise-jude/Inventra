import "server-only";
import { ApiError, validationError, type ServiceModule } from "@/lib/api-platform/types";
import { WALLET_PRICES } from "@/lib/api-platform/plans";
import { obj, reqStr, round2, stringArray } from "@/lib/api-platform/validate";
import { connectionFor, connectionRoutes } from "@/lib/api-platform/connections";
import { sendPush } from "@/lib/api-platform/providers/connected";
import { logMessages } from "@/lib/api-platform/services/notifications";

const MAX_DEVICES = 100;

function readServiceAccount(body: Record<string, unknown>) {
  const raw = body.serviceAccount;
  const text = typeof raw === "string" ? raw : JSON.stringify(raw ?? null);
  let account: Record<string, string> | null;
  try {
    account = JSON.parse(text);
  } catch {
    account = null;
  }
  if (!account?.project_id || !account.client_email || !account.private_key) {
    throw validationError("'serviceAccount' must be the service account JSON from Firebase, with project_id, client_email and private_key.");
  }
  return { text, projectId: account.project_id };
}

export const pushService: ServiceModule = {
  key: "push",
  routes: [
    ...connectionRoutes({
      provider: "firebase",
      label: "Firebase",
      body: { serviceAccount: { project_id: "my-app", client_email: "firebase-adminsdk@my-app.iam.gserviceaccount.com", private_key: "-----BEGIN PRIVATE KEY-----…" } },
      read(body) {
        const { text, projectId } = readServiceAccount(body);
        return { credentials: { serviceAccount: text }, hint: `Project ${projectId}` };
      },
    }),
    {
      method: "POST",
      path: "/send",
      summary: "Send a push notification",
      description: "Send to up to 100 device tokens. You pay only for deliveries Firebase accepts, and 'invalidTokens' lists devices to stop sending to. Sandbox: nothing is sent; tokens starting with 'bad' come back as invalid.",
      cost: `₦${WALLET_PRICES.push_device} per device`,
      body: { tokens: ["fcm-device-token"], title: "Your order shipped", body: "Order #8812 is on its way.", data: { orderId: "8812" } },
      async handler(ctx) {
        const body = await ctx.json();
        const tokens = [...new Set(stringArray(body, "tokens", MAX_DEVICES))];
        if (tokens.length === 0) throw validationError("'tokens' needs at least one device token.");
        const title = reqStr(body, "title", { max: 120 });
        const text = reqStr(body, "body", { max: 1000 });
        const data = Object.fromEntries(Object.entries(obj(body, "data")).map(([k, v]) => [k, String(v)]));

        if (ctx.sandbox) {
          const invalidTokens = tokens.filter((t) => t.startsWith("bad"));
          await logMessages(ctx, tokens.map((t) => ({ channel: "push", recipient: t.slice(0, 80), subject: title, status: "simulated", provider: "sandbox", cost: 0 })));
          return { status: "simulated", sent: tokens.length - invalidTokens.length, failed: invalidTokens.length, invalidTokens, cost: 0 };
        }

        const creds = await connectionFor(ctx, "firebase", "Firebase");
        const cost = await ctx.charge("push_device", tokens.length, `Push to ${tokens.length} device(s)`);
        let results: Awaited<ReturnType<typeof sendPush>>;
        try {
          results = await sendPush(creds, tokens, { title, body: text, data });
        } catch (err) {
          await ctx.refund(cost, "Push failed — refunded");
          if (err instanceof ApiError) throw err;
          throw new ApiError(502, "upstream_error", "Firebase did not respond. You have not been charged.");
        }
        const failed = results.filter((r) => !r.ok);
        if (failed.length) await ctx.refund(round2((cost / tokens.length) * failed.length), `${failed.length} push(es) failed — refunded`);
        await logMessages(
          ctx,
          results.map((r) => ({ channel: "push", recipient: r.token.slice(0, 80), subject: title, status: r.ok ? "sent" : "failed", provider: "firebase", provider_message_id: r.messageId, cost: r.ok ? cost / tokens.length : 0, error: r.error })),
        );
        return {
          status: failed.length === 0 ? "sent" : failed.length === tokens.length ? "failed" : "partial",
          sent: tokens.length - failed.length,
          failed: failed.length,
          invalidTokens: results.filter((r) => r.unregistered).map((r) => r.token),
          errors: failed.slice(0, 5).map((f) => f.error),
          cost: round2((cost / tokens.length) * (tokens.length - failed.length)),
        };
      },
    },
  ],
};
