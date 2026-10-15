import "server-only";
import crypto from "node:crypto";
import { ApiError, conflict, notFound, validationError, type ApiContext, type ServiceModule } from "@/lib/api-platform/types";
import { email, maskId, obj, pagination, reqNum, reqStr, str } from "@/lib/api-platform/validate";
import { paymentPlatformFee } from "@/lib/api-platform/plans";
import { createSubaccount, initializeSplitTransaction, listBanks, paystackKeyFor, resolveAccount, verifyTransaction } from "@/lib/api-platform/providers/paystack-api";

// Collections for API customers, via Paystack split payments: the payer
// pays into Inventra's Paystack integration, Paystack settles the money to
// the merchant's own subaccount (their bank account) and our platform fee
// (transaction_charge) to Inventra. Inventra never holds merchant funds.
//
// Without PAYSTACK_TEST_SECRET_KEY, sandbox calls are simulated locally.

export const MERCHANT_PAYMENT_PURPOSE = "api_merchant_payment";

const SANDBOX_BANKS = [
  { name: "Access Bank", code: "044", slug: "access-bank", type: "nuban" },
  { name: "Guaranty Trust Bank", code: "058", slug: "guaranty-trust-bank", type: "nuban" },
  { name: "Zenith Bank", code: "057", slug: "zenith-bank", type: "nuban" },
  { name: "First Bank of Nigeria", code: "011", slug: "first-bank-of-nigeria", type: "nuban" },
  { name: "United Bank For Africa", code: "033", slug: "united-bank-for-africa", type: "nuban" },
  { name: "Opay", code: "999992", slug: "paycom", type: "nuban" },
  { name: "Moniepoint MFB", code: "50515", slug: "moniepoint-mfb-ng", type: "nuban" },
];

function key(ctx: ApiContext): string | null {
  const k = paystackKeyFor(ctx.environment);
  if (!k && !ctx.sandbox) throw new ApiError(503, "provider_not_configured", "Payments are not available yet. Contact support.");
  return k;
}

function readAccount(body: Record<string, unknown>) {
  const accountNumber = reqStr(body, "accountNumber", { max: 10 });
  if (!/^\d{10}$/.test(accountNumber)) throw validationError("'accountNumber' must be a 10-digit NUBAN.");
  const bankCode = reqStr(body, "bankCode", { max: 10 });
  return { accountNumber, bankCode };
}

function mapTxn(t: Record<string, any>) {
  return {
    reference: t.reference,
    amount: Number(t.amount),
    currency: t.currency,
    email: t.email,
    status: t.status,
    channel: t.channel,
    subaccountCode: t.subaccount_code,
    platformFee: Number(t.platform_fee),
    authorizationUrl: t.authorization_url,
    metadata: t.metadata,
    paidAt: t.paid_at,
    createdAt: t.created_at,
  };
}

async function refreshStatus(ctx: ApiContext, txn: Record<string, any>) {
  if (txn.status !== "pending") return txn;
  const k = key(ctx);
  let status = "pending", channel = null as string | null, paidAt = null as string | null;
  if (!k) {
    // Simulated sandbox: checkouts complete instantly.
    status = "success";
    channel = "card";
    paidAt = new Date().toISOString();
  } else {
    const v = await verifyTransaction(k, txn.reference);
    if (v.amount !== Math.round(Number(txn.amount) * 100)) {
      console.error("[Inventra] Paystack amount mismatch on", txn.reference);
      return txn;
    }
    status = v.status === "success" ? "success" : v.status === "failed" ? "failed" : v.status === "abandoned" ? "abandoned" : "pending";
    channel = v.channel ?? null;
    paidAt = v.paid_at;
  }
  if (status === "pending") return txn;
  const { data } = await ctx.admin
    .from("api_payment_transactions")
    .update({ status, channel, paid_at: paidAt })
    .eq("id", txn.id)
    .eq("status", "pending")
    .select("*")
    .maybeSingle();
  return data ?? { ...txn, status, channel, paid_at: paidAt };
}

export const paymentsService: ServiceModule = {
  key: "payments",
  routes: [
    {
      method: "GET",
      path: "/banks",
      summary: "List Nigerian banks and their codes",
      async handler(ctx) {
        const k = key(ctx);
        return k ? listBanks(k) : SANDBOX_BANKS;
      },
    },
    {
      method: "POST",
      path: "/resolve-account",
      summary: "Look up the account name for a bank account",
      body: { accountNumber: "0123456789", bankCode: "058" },
      async handler(ctx) {
        const { accountNumber, bankCode } = readAccount(await ctx.json());
        const k = key(ctx);
        if (!k) return { accountNumber, accountName: "SANDBOX TEST ACCOUNT", bankCode, sandbox: true };
        return { ...(await resolveAccount(k, accountNumber, bankCode)), bankCode };
      },
    },
    {
      method: "POST",
      path: "/subaccounts",
      summary: "Create a settlement subaccount",
      description: "Registers the bank account your collections settle to. The first one becomes your default.",
      body: { businessName: "Ada's Fabrics", bankCode: "058", accountNumber: "0123456789", email: "accounts@adasfabrics.ng" },
      async handler(ctx) {
        const body = await ctx.json();
        const businessName = reqStr(body, "businessName", { max: 120 });
        const { accountNumber, bankCode } = readAccount(body);
        const k = key(ctx);
        let code: string, accountName: string | null = null;
        if (k) {
          const resolved = await resolveAccount(k, accountNumber, bankCode);
          accountName = resolved.accountName;
          const sub = await createSubaccount(k, { businessName, bankCode, accountNumber, description: str(body, "description", { max: 200 }), email: email(body, "email") });
          code = sub.subaccount_code;
        } else {
          code = `ACCT_sandbox${crypto.randomBytes(5).toString("hex")}`;
          accountName = "SANDBOX TEST ACCOUNT";
        }
        const banks = k ? await listBanks(k) : SANDBOX_BANKS;
        const { count } = await ctx.admin.from("payment_subaccounts").select("id", { count: "exact", head: true }).eq("org_id", ctx.orgId).eq("environment", ctx.environment);
        const { data, error } = await ctx.admin
          .from("payment_subaccounts")
          .insert({
            org_id: ctx.orgId,
            environment: ctx.environment,
            subaccount_code: code,
            business_name: businessName,
            bank_code: bankCode,
            bank_name: banks.find((b) => b.code === bankCode)?.name ?? null,
            account_number_masked: maskId(accountNumber, 4),
            account_name: accountName,
            is_default: (count ?? 0) === 0,
          })
          .select("subaccount_code, business_name, bank_name, account_number_masked, account_name, is_default, created_at")
          .single();
        if (error) {
          if (error.code === "23505") throw conflict("This subaccount already exists.");
          throw error;
        }
        return {
          subaccountCode: data.subaccount_code,
          businessName: data.business_name,
          bankName: data.bank_name,
          accountNumber: data.account_number_masked,
          accountName: data.account_name,
          isDefault: data.is_default,
          createdAt: data.created_at,
        };
      },
    },
    {
      method: "GET",
      path: "/subaccounts",
      summary: "List settlement subaccounts",
      async handler(ctx) {
        const { data, error } = await ctx.admin
          .from("payment_subaccounts")
          .select("subaccount_code, business_name, bank_name, account_number_masked, account_name, is_default, created_at")
          .eq("org_id", ctx.orgId)
          .eq("environment", ctx.environment)
          .order("created_at");
        if (error) throw error;
        return (data ?? []).map((s) => ({ subaccountCode: s.subaccount_code, businessName: s.business_name, bankName: s.bank_name, accountNumber: s.account_number_masked, accountName: s.account_name, isDefault: s.is_default, createdAt: s.created_at }));
      },
    },
    {
      method: "POST",
      path: "/checkouts",
      summary: "Create a checkout (initialize a payment)",
      description:
        "Returns a hosted checkout URL (card, bank transfer, USSD). Redirect the payer there; on return, call GET /payments/checkouts/{reference}. Funds settle to your subaccount minus the platform fee.",
      body: { email: "customer@example.com", amount: 25000, reference: "order_8812", callbackUrl: "https://yourshop.ng/paid", metadata: { orderId: "8812" } },
      response: { reference: "order_8812", authorizationUrl: "https://checkout.paystack.com/…", amount: 25000, platformFee: 125, status: "pending" },
      async handler(ctx) {
        const body = await ctx.json();
        const payerEmail = email(body, "email", { required: true })!;
        const amount = reqNum(body, "amount", { min: 100, max: 50_000_000 });
        const reference = str(body, "reference", { max: 100 }) ?? `inv_${crypto.randomBytes(8).toString("hex")}`;
        if (!/^[A-Za-z0-9_.=-]+$/.test(reference)) throw validationError("'reference' may only contain letters, numbers and - _ . =");
        const callbackUrl = str(body, "callbackUrl", { max: 500 });
        if (callbackUrl && !/^https?:\/\//.test(callbackUrl)) throw validationError("'callbackUrl' must be an http(s) URL.");
        const metadata = obj(body, "metadata");
        if (JSON.stringify(metadata).length > 4000) throw validationError("'metadata' is larger than 4 KB.");

        const requestedSub = str(body, "subaccount", { max: 50 });
        const subQuery = ctx.admin.from("payment_subaccounts").select("subaccount_code").eq("org_id", ctx.orgId).eq("environment", ctx.environment);
        const { data: sub } = requestedSub
          ? await subQuery.eq("subaccount_code", requestedSub).maybeSingle()
          : await subQuery.order("is_default", { ascending: false }).order("created_at").limit(1).maybeSingle();
        if (!sub) throw validationError(requestedSub ? `Unknown subaccount '${requestedSub}'.` : "Create a settlement subaccount first (POST /payments/subaccounts).");
        const subaccount: string = sub.subaccount_code;

        const fee = paymentPlatformFee(amount);
        const { data: dupe } = await ctx.admin.from("api_payment_transactions").select("id").eq("reference", reference).maybeSingle();
        if (dupe) throw conflict(`Reference '${reference}' has already been used.`);

        const k = key(ctx);
        const authorizationUrl = k
          ? (
              await initializeSplitTransaction(k, {
                email: payerEmail,
                amountKobo: Math.round(amount * 100),
                reference,
                callbackUrl,
                subaccount,
                platformFeeKobo: Math.round(fee * 100),
                // No org_id key here on purpose: the subscription webhook
                // treats metadata.org_id as "an Inventra plan payment".
                metadata: { ...metadata, purpose: MERCHANT_PAYMENT_PURPOSE, api_org: ctx.orgId, api_env: ctx.environment },
              })
            ).authorization_url
          : `https://checkout.paystack.com/sandbox-simulated/${reference}`;

        const { data, error } = await ctx.admin
          .from("api_payment_transactions")
          .insert({
            org_id: ctx.orgId,
            environment: ctx.environment,
            reference,
            amount,
            email: payerEmail,
            subaccount_code: subaccount,
            platform_fee: fee,
            authorization_url: authorizationUrl,
            metadata,
          })
          .select("*")
          .single();
        if (error) throw error;
        return { ...mapTxn(data), ...(k ? {} : { sandbox: true, note: "Simulated checkout: it is marked paid the first time you verify it." }) };
      },
    },
    {
      method: "GET",
      path: "/checkouts/:reference",
      summary: "Verify a payment",
      description: "Checks the payment with Paystack and returns its status: pending, success, failed or abandoned.",
      async handler(ctx) {
        const { data } = await ctx.admin
          .from("api_payment_transactions")
          .select("*")
          .eq("org_id", ctx.orgId)
          .eq("environment", ctx.environment)
          .eq("reference", ctx.params.reference)
          .maybeSingle();
        if (!data) throw notFound(`Payment '${ctx.params.reference}'`);
        return mapTxn(await refreshStatus(ctx, data));
      },
    },
    {
      method: "GET",
      path: "/checkouts",
      summary: "List payments",
      query: { status: "pending | success | failed | abandoned", limit: "1–100", offset: "0+" },
      async handler(ctx) {
        const { limit, offset } = pagination(ctx.query);
        let q = ctx.admin
          .from("api_payment_transactions")
          .select("*", { count: "exact" })
          .eq("org_id", ctx.orgId)
          .eq("environment", ctx.environment)
          .order("created_at", { ascending: false })
          .range(offset, offset + limit - 1);
        const status = ctx.query.get("status");
        if (status) q = q.eq("status", status);
        const { data, error, count } = await q;
        if (error) throw error;
        return { items: (data ?? []).map(mapTxn), pagination: { limit, offset, total: count ?? 0 } };
      },
    },
  ],
};
