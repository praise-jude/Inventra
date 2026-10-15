import "server-only";
import { notFound, validationError, type ApiContext, type ServiceModule } from "@/lib/api-platform/types";
import { email, isUuid, num, oneOf, pagination, phone, round2, str } from "@/lib/api-platform/validate";
import { lookupCardBin } from "@/lib/api-platform/providers/paystack-api";

// Common throwaway-inbox domains. Not exhaustive — orgs can extend it with
// email_domain entries on their own blocklist.
const DISPOSABLE_DOMAINS = new Set([
  "mailinator.com", "guerrillamail.com", "10minutemail.com", "tempmail.com", "temp-mail.org", "yopmail.com", "trashmail.com",
  "getnada.com", "sharklasers.com", "dispostable.com", "fakeinbox.com", "maildrop.cc", "throwawaymail.com", "mintemail.com",
  "emailondeck.com", "moakt.com", "mohmal.com", "burnermail.io", "tempail.com", "mailnesia.com", "spamgourmet.com",
]);

interface Reason {
  code: string;
  message: string;
  weight: number;
}

interface CheckInput {
  reference?: string;
  amount: number;
  currency: string;
  email?: string;
  phone?: string;
  ip?: string;
  deviceId?: string;
  cardBin?: string;
  billingCountry?: string;
  shippingCountry?: string;
  ipCountry?: string;
  accountCreatedAt?: string;
  localHour?: number;
  paymentMethod?: string;
}

async function countSince(ctx: ApiContext, column: string, value: string, sinceMs: number) {
  const { count } = await ctx.admin
    .from("fraud_checks")
    .select("id", { count: "exact", head: true })
    .eq("org_id", ctx.orgId)
    .eq("environment", ctx.environment)
    .eq(column, value)
    .gte("created_at", new Date(Date.now() - sinceMs).toISOString());
  return count ?? 0;
}

async function score(ctx: ApiContext, input: CheckInput) {
  const reasons: Reason[] = [];
  const add = (code: string, message: string, weight: number) => reasons.push({ code, message, weight });

  // Lists first: an allow-list hit short-circuits, a block-list hit is decisive.
  const candidates: [string, string | undefined][] = [
    ["email", input.email],
    ["email_domain", input.email?.split("@")[1]],
    ["ip", input.ip],
    ["device", input.deviceId],
    ["phone", input.phone],
    ["card_bin", input.cardBin],
  ];
  const present = candidates.filter((c): c is [string, string] => !!c[1]);
  if (present.length) {
    const { data: hits } = await ctx.admin
      .from("fraud_list_entries")
      .select("list, type, value, reason")
      .eq("org_id", ctx.orgId)
      .eq("environment", ctx.environment)
      .in("value", present.map(([, v]) => v.toLowerCase()));
    const matched = (hits ?? []).filter((h) => present.some(([t, v]) => t === h.type && v.toLowerCase() === h.value));
    if (matched.some((h) => h.list === "allow")) {
      return { score: 0, decision: "approve" as const, reasons: [{ code: "allow_listed", message: "Matched your allow list.", weight: 0 }] };
    }
    for (const h of matched.filter((m) => m.list === "block")) add(`blocked_${h.type}`, `${h.type} is on your block list${h.reason ? ` (${h.reason})` : ""}.`, 100);
  }

  // Past confirmed fraud with the same identifiers.
  const priorFraudFilters = present.filter(([t]) => ["email", "ip", "device", "phone"].includes(t));
  if (priorFraudFilters.length) {
    const col = { email: "email", ip: "ip", device: "device_id", phone: "phone" } as Record<string, string>;
    const ors = priorFraudFilters.map(([t, v]) => `${col[t]}.eq.${JSON.stringify(t === "email" ? v.toLowerCase() : v)}`).join(",");
    const { count } = await ctx.admin
      .from("fraud_checks")
      .select("id", { count: "exact", head: true })
      .eq("org_id", ctx.orgId)
      .eq("environment", ctx.environment)
      .eq("outcome", "fraud")
      .or(ors);
    if ((count ?? 0) > 0) add("previous_fraud", "Identifiers match a transaction you marked as fraud.", 60);
  }

  if (input.email) {
    const [local, domain] = input.email.split("@");
    if (DISPOSABLE_DOMAINS.has(domain)) add("disposable_email", "Email uses a disposable inbox provider.", 30);
    if ((local.match(/\d/g) ?? []).length >= 6) add("numeric_email", "Email username is mostly digits.", 8);
  }

  // Velocity: many attempts from one identity in a short window is the
  // strongest single signal for card testing.
  const velocity: [string, string | undefined, string][] = [
    ["email", input.email, "email"],
    ["ip", input.ip, "IP address"],
    ["device_id", input.deviceId, "device"],
    ["card_bin", input.cardBin, "card BIN"],
  ];
  for (const [col, value, label] of velocity) {
    if (!value) continue;
    const [hour, day] = await Promise.all([countSince(ctx, col, value, 3_600_000), countSince(ctx, col, value, 86_400_000)]);
    const limitHour = col === "card_bin" ? 15 : 5;
    if (hour >= limitHour) add(`velocity_${col}_1h`, `${hour} attempts from this ${label} in the last hour.`, col === "card_bin" ? 15 : 25);
    else if (day >= limitHour * 3) add(`velocity_${col}_24h`, `${day} attempts from this ${label} in 24 hours.`, 12);
  }

  // Amount relative to this org's own history.
  const { data: recent } = await ctx.admin
    .from("fraud_checks")
    .select("amount")
    .eq("org_id", ctx.orgId)
    .eq("environment", ctx.environment)
    .not("amount", "is", null)
    .order("created_at", { ascending: false })
    .limit(500);
  const amounts = (recent ?? []).map((r) => Number(r.amount)).filter((a) => a > 0);
  if (amounts.length >= 20) {
    const mean = amounts.reduce((a, b) => a + b, 0) / amounts.length;
    const sd = Math.sqrt(amounts.reduce((s, a) => s + (a - mean) ** 2, 0) / amounts.length) || mean;
    const z = (input.amount - mean) / sd;
    if (z > 4) add("amount_outlier", `Amount is far above your usual (${Math.round(mean).toLocaleString()} average).`, 20);
    else if (z > 2.5) add("amount_high", "Amount is higher than usual for your business.", 8);
  }
  if (input.amount >= 1_000_000 && input.currency === "NGN") add("large_amount", "Large transaction (₦1m+).", 10);
  if (input.amount > 0 && input.amount % 1000 === 0 && input.amount >= 100_000) add("round_amount", "Large round-number amount.", 3);

  // Geography mismatches.
  const countries = { ip: input.ipCountry?.toUpperCase(), billing: input.billingCountry?.toUpperCase(), shipping: input.shippingCountry?.toUpperCase() };
  let binCountry: string | undefined;
  if (input.cardBin && !ctx.sandbox) {
    const bin = await lookupCardBin(input.cardBin).catch(() => null);
    binCountry = bin?.countryCode?.toUpperCase();
    if (bin?.cardType === "prepaid" || bin?.brand === "prepaid") add("prepaid_card", "Card is prepaid.", 6);
  }
  if (countries.ip && countries.billing && countries.ip !== countries.billing) add("ip_billing_mismatch", `IP country (${countries.ip}) differs from billing country (${countries.billing}).`, 15);
  if (countries.billing && countries.shipping && countries.billing !== countries.shipping) add("billing_shipping_mismatch", "Billing and shipping countries differ.", 10);
  if (binCountry && countries.billing && binCountry !== countries.billing) add("card_country_mismatch", `Card was issued in ${binCountry}, billing country is ${countries.billing}.`, 18);
  if (binCountry && countries.ip && binCountry !== countries.ip) add("card_ip_mismatch", `Card country (${binCountry}) differs from IP country (${countries.ip}).`, 10);

  if (input.accountCreatedAt) {
    const ageHours = (Date.now() - new Date(input.accountCreatedAt).getTime()) / 3_600_000;
    if (ageHours >= 0 && ageHours < 1 && input.amount >= 50_000) add("new_account_high_value", "Account is under an hour old and the order is high value.", 20);
    else if (ageHours >= 0 && ageHours < 24) add("new_account", "Account created in the last 24 hours.", 6);
  }
  if (input.localHour !== undefined && input.localHour >= 1 && input.localHour <= 4) add("unusual_hour", "Placed between 1am and 5am local time.", 5);
  if (!input.email && !input.phone && !input.deviceId) add("anonymous", "No email, phone or device ID to identify the customer.", 10);

  const total = Math.min(100, reasons.reduce((s, r) => s + r.weight, 0));
  const decision = total >= 70 ? "decline" : total >= 35 ? "review" : "approve";
  return { score: total, decision: decision as "approve" | "review" | "decline", reasons: reasons.sort((a, b) => b.weight - a.weight), binCountry };
}

export const fraudService: ServiceModule = {
  key: "fraud",
  routes: [
    {
      method: "POST",
      path: "/checks",
      summary: "Create a risk check for a transaction",
      description:
        "Returns a 0–100 risk score with approve (<35), review (35–69) or decline (70+), and the reasons. The more fields you send, the better the score. Report outcomes via /checks/{id}/feedback.",
      body: {
        reference: "order_8812",
        amount: 185000,
        currency: "NGN",
        email: "buyer@example.com",
        phone: "08031234567",
        ip: "102.89.34.10",
        ipCountry: "NG",
        deviceId: "dev_7f3a",
        cardBin: "539983",
        billingCountry: "NG",
        shippingCountry: "NG",
        accountCreatedAt: "2026-10-14T21:03:00Z",
      },
      response: { id: "uuid", score: 42, decision: "review", reasons: [{ code: "velocity_ip_1h", message: "6 attempts from this IP address in the last hour.", weight: 25 }] },
      async handler(ctx) {
        const body = await ctx.json();
        const cardBin = str(body, "cardBin", { max: 8 });
        if (cardBin && !/^\d{6,8}$/.test(cardBin)) throw validationError("'cardBin' must be the first 6–8 digits of the card.");
        const input: CheckInput = {
          reference: str(body, "reference", { max: 120 }),
          amount: num(body, "amount", { required: true, min: 0 })!,
          currency: (str(body, "currency", { max: 3 }) ?? "NGN").toUpperCase(),
          email: email(body, "email"),
          phone: phone(body, "phone"),
          ip: str(body, "ip", { max: 45 }),
          deviceId: str(body, "deviceId", { max: 200 }),
          cardBin,
          billingCountry: str(body, "billingCountry", { max: 2 }),
          shippingCountry: str(body, "shippingCountry", { max: 2 }),
          ipCountry: str(body, "ipCountry", { max: 2 }),
          accountCreatedAt: str(body, "accountCreatedAt", { max: 40 }),
          localHour: num(body, "localHour", { min: 0, max: 23, int: true }),
        };
        const result = await score(ctx, input);
        const { data, error } = await ctx.admin
          .from("fraud_checks")
          .insert({
            org_id: ctx.orgId,
            environment: ctx.environment,
            reference: input.reference ?? null,
            amount: input.amount,
            currency: input.currency,
            email: input.email ?? null,
            phone: input.phone ?? null,
            ip: input.ip ?? null,
            device_id: input.deviceId ?? null,
            card_bin: input.cardBin ?? null,
            score: result.score,
            decision: result.decision,
            reasons: result.reasons,
          })
          .select("id, created_at")
          .single();
        if (error) throw error;
        return { id: data.id, reference: input.reference ?? null, score: result.score, decision: result.decision, reasons: result.reasons, cardCountry: result.binCountry ?? null, createdAt: data.created_at };
      },
    },
    {
      method: "POST",
      path: "/checks/:id/feedback",
      summary: "Report the real outcome of a checked transaction",
      description: "Marking fraud raises the score of future transactions that share its email, phone, IP or device.",
      body: { outcome: "fraud" },
      async handler(ctx) {
        if (!isUuid(ctx.params.id)) throw notFound("Check");
        const outcome = oneOf(await ctx.json(), "outcome", ["fraud", "legit"] as const);
        const { data, error } = await ctx.admin
          .from("fraud_checks")
          .update({ outcome })
          .eq("org_id", ctx.orgId)
          .eq("environment", ctx.environment)
          .eq("id", ctx.params.id)
          .select("id, outcome")
          .maybeSingle();
        if (error) throw error;
        if (!data) throw notFound("Check");
        return data;
      },
    },
    {
      method: "GET",
      path: "/checks",
      summary: "List past checks",
      query: { decision: "approve | review | decline", limit: "1–100", offset: "0+" },
      async handler(ctx) {
        const { limit, offset } = pagination(ctx.query);
        let q = ctx.admin
          .from("fraud_checks")
          .select("id, reference, amount, currency, email, score, decision, reasons, outcome, created_at", { count: "exact" })
          .eq("org_id", ctx.orgId)
          .eq("environment", ctx.environment)
          .order("created_at", { ascending: false })
          .range(offset, offset + limit - 1);
        const decision = ctx.query.get("decision");
        if (decision) q = q.eq("decision", decision);
        const { data, error, count } = await q;
        if (error) throw error;
        return {
          items: (data ?? []).map((c) => ({ id: c.id, reference: c.reference, amount: c.amount === null ? null : round2(Number(c.amount)), currency: c.currency, email: c.email, score: c.score, decision: c.decision, reasons: c.reasons, outcome: c.outcome, createdAt: c.created_at })),
          pagination: { limit, offset, total: count ?? 0 },
        };
      },
    },
    {
      method: "POST",
      path: "/lists",
      summary: "Create a block-list or allow-list entry",
      body: { list: "block", type: "email_domain", value: "suspicious-mail.com", reason: "Chargebacks" },
      async handler(ctx) {
        const body = await ctx.json();
        const entry = {
          org_id: ctx.orgId,
          environment: ctx.environment,
          list: oneOf(body, "list", ["block", "allow"] as const),
          type: oneOf(body, "type", ["email", "ip", "device", "phone", "card_bin", "email_domain"] as const),
          value: str(body, "value", { required: true, max: 254 })!.toLowerCase(),
          reason: str(body, "reason", { max: 300 }) ?? null,
        };
        const { data, error } = await ctx.admin
          .from("fraud_list_entries")
          .upsert(entry, { onConflict: "org_id,environment,type,value" })
          .select("id, list, type, value, reason, created_at")
          .single();
        if (error) throw error;
        return data;
      },
    },
    {
      method: "GET",
      path: "/lists",
      summary: "List block-list and allow-list entries",
      async handler(ctx) {
        const { data, error } = await ctx.admin
          .from("fraud_list_entries")
          .select("id, list, type, value, reason, created_at")
          .eq("org_id", ctx.orgId)
          .eq("environment", ctx.environment)
          .order("created_at", { ascending: false })
          .limit(1000);
        if (error) throw error;
        return data ?? [];
      },
    },
    {
      method: "DELETE",
      path: "/lists/:id",
      summary: "Delete a list entry",
      async handler(ctx) {
        if (!isUuid(ctx.params.id)) throw notFound("List entry");
        const { data, error } = await ctx.admin
          .from("fraud_list_entries")
          .delete()
          .eq("org_id", ctx.orgId)
          .eq("environment", ctx.environment)
          .eq("id", ctx.params.id)
          .select("id")
          .maybeSingle();
        if (error) throw error;
        if (!data) throw notFound("List entry");
        return { deleted: true, id: data.id };
      },
    },
  ],
};
