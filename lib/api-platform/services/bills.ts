import "server-only";
import crypto from "node:crypto";
import { ApiError, notFound, validationError, type AdminClient, type ApiContext, type ServiceModule } from "@/lib/api-platform/types";
import { WALLET_PRICES, type ApiEnvironment } from "@/lib/api-platform/plans";
import { num, oneOf, pagination, reqNum, reqStr, str } from "@/lib/api-platform/validate";
import { vtpassCreds, vtpassPay, vtpassRequery, vtpassRequestId, vtpassVariations, vtpassVerify, type BillOutcome } from "@/lib/api-platform/providers/vtpass";

// Purchases move real value, so the order of steps matters:
//   1. Claim the customer's reference (a retry returns the first purchase).
//   2. Debit the wallet.
//   3. Ask the provider, then settle: refund only on a definite failure.
// Anything unclear stays pending until a requery gives a final answer.

export type BillCategory = "airtime" | "data" | "electricity" | "cable" | "exam";

interface BillService {
  id: string;
  name: string;
  category: BillCategory;
}

const service = (category: BillCategory, id: string, name: string): BillService => ({ id, name, category });

export const BILL_SERVICES: BillService[] = [
  service("airtime", "mtn", "MTN Airtime"),
  service("airtime", "airtel", "Airtel Airtime"),
  service("airtime", "glo", "Glo Airtime"),
  service("airtime", "etisalat", "9mobile Airtime"),
  service("data", "mtn-data", "MTN Data"),
  service("data", "airtel-data", "Airtel Data"),
  service("data", "glo-data", "Glo Data"),
  service("data", "etisalat-data", "9mobile Data"),
  service("electricity", "ikeja-electric", "Ikeja Electric (IKEDC)"),
  service("electricity", "eko-electric", "Eko Electric (EKEDC)"),
  service("electricity", "abuja-electric", "Abuja Electric (AEDC)"),
  service("electricity", "kano-electric", "Kano Electric (KEDCO)"),
  service("electricity", "portharcourt-electric", "Port Harcourt Electric (PHED)"),
  service("electricity", "ibadan-electric", "Ibadan Electric (IBEDC)"),
  service("electricity", "enugu-electric", "Enugu Electric (EEDC)"),
  service("electricity", "kaduna-electric", "Kaduna Electric (KAEDCO)"),
  service("electricity", "jos-electric", "Jos Electric (JED)"),
  service("electricity", "benin-electric", "Benin Electric (BEDC)"),
  service("cable", "dstv", "DStv"),
  service("cable", "gotv", "GOtv"),
  service("cable", "startimes", "StarTimes"),
  service("exam", "waec-registration", "WAEC Registration PIN"),
  service("exam", "waec", "WAEC Result Checker PIN"),
];

const MIN_AMOUNT = 50;
const MAX_AMOUNT = 100_000;

// What the wallet pays on top of the face value. Airtime, data and exam PINs
// earn the provider's commission instead.
export function billFee(category: BillCategory): number {
  return category === "electricity" || category === "cable" ? WALLET_PRICES.bill_service_fee : 0;
}

const SANDBOX_PLANS: Record<string, { code: string; name: string; amount: number }[]> = {
  data: [
    { code: "data-1gb", name: "1GB (30 days)", amount: 500 },
    { code: "data-5gb", name: "5GB (30 days)", amount: 2000 },
  ],
  cable: [
    { code: "cable-basic", name: "Basic (1 month)", amount: 2500 },
    { code: "cable-premium", name: "Premium (1 month)", amount: 12000 },
  ],
  exam: [{ code: "exam-pin", name: "Exam PIN", amount: 3500 }],
};

function findService(id: string): BillService {
  const found = BILL_SERVICES.find((s) => s.id === id);
  if (!found) throw validationError(`Unknown bill service '${id}'. See GET /bills/services.`);
  return found;
}

function liveOnly(ctx: ApiContext) {
  const creds = vtpassCreds(ctx.environment);
  if (!creds && !ctx.sandbox) throw new ApiError(503, "provider_not_configured", "Bill payments are not available yet. Contact support.");
  return creds;
}

async function plansFor(ctx: ApiContext, s: BillService) {
  const creds = liveOnly(ctx);
  return creds ? vtpassVariations(creds, s.id) : (SANDBOX_PLANS[s.category] ?? []);
}

interface BillRow {
  id: string;
  org_id: string;
  environment: ApiEnvironment;
  reference: string;
  category: BillCategory;
  service_id: string;
  variation_code: string | null;
  customer_id: string;
  quantity: number;
  face_amount: number;
  fee: number;
  charged_amount: number;
  provider: string;
  provider_request_id: string;
  provider_transaction_id: string | null;
  status: "processing" | BillOutcome;
  token: string | null;
  units: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

function mapBill(b: BillRow) {
  return {
    id: b.id,
    reference: b.reference,
    status: b.status === "processing" ? "pending" : b.status,
    category: b.category,
    service: b.service_id,
    plan: b.variation_code,
    customerId: b.customer_id,
    quantity: b.quantity,
    amount: Number(b.face_amount),
    fee: Number(b.fee),
    charged: Number(b.charged_amount),
    token: b.token,
    units: b.units,
    error: b.error,
    createdAt: b.created_at,
    updatedAt: b.updated_at,
  };
}

// The status guard is what makes this safe to run from two places at once:
// only the caller that moves the row out of an open state refunds it.
export async function settleBill(admin: AdminClient, row: BillRow, result: { outcome: BillOutcome; transactionId?: string | null; token?: string | null; units?: string | null; message?: string | null }): Promise<BillRow> {
  const { data } = await admin
    .from("bill_transactions")
    .update({
      status: result.outcome,
      provider_transaction_id: result.transactionId ?? row.provider_transaction_id,
      token: result.token ?? row.token,
      units: result.units ?? row.units,
      error: result.outcome === "failed" ? (result.message ?? "The provider could not complete this purchase.") : null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id)
    .in("status", ["processing", "pending"])
    .select("*")
    .maybeSingle<BillRow>();
  if (!data) return row;
  if (result.outcome === "failed" && Number(row.charged_amount) > 0) {
    const { error } = await admin.rpc("api_wallet_credit", {
      p_org_id: row.org_id,
      p_amount: Number(row.charged_amount),
      p_kind: "refund",
      p_description: `Bill payment ${row.reference} failed — refunded`,
      p_reference: `bill_refund:${row.id}`,
    });
    if (error) console.error("[Inventra] bill refund failed:", row.id, error);
  }
  return data;
}

// Sandbox test numbers: ending in 0 fails; ending in 9 stays pending until
// it is next read. Everything else succeeds straight away.
export function simulateBill(customerId: string, category: BillCategory): { outcome: BillOutcome; token: string | null; units: string | null } {
  if (customerId.endsWith("0")) return { outcome: "failed", token: null, units: null };
  if (customerId.endsWith("9")) return { outcome: "pending", token: null, units: null };
  return { outcome: "success", token: category === "electricity" ? "1234-5678-9012-3456-7890" : category === "exam" ? "0100070365657400875" : null, units: category === "electricity" ? "42.5 kWh" : null };
}

const SETTLE_AFTER_MS = 5 * 60_000;

async function refreshBill(admin: AdminClient, row: BillRow): Promise<BillRow> {
  if (row.status !== "pending" && row.status !== "processing") return row;
  const age = Date.now() - new Date(row.created_at).getTime();
  // Still in flight: the purchase request hasn't come back yet, and a status
  // check now could refund something that is about to be delivered.
  if (row.status === "processing" && age < SETTLE_AFTER_MS) return row;
  if (row.provider === "sandbox") {
    return settleBill(admin, row, { outcome: "success", token: row.category === "electricity" ? "1234-5678-9012-3456-7890" : null, units: row.category === "electricity" ? "42.5 kWh" : null });
  }
  const creds = vtpassCreds(row.environment);
  if (!creds) return row;
  const result = await vtpassRequery(creds, row.provider_request_id, age >= SETTLE_AFTER_MS).catch(() => null);
  if (!result || result.outcome === "pending") return row;
  return settleBill(admin, row, result);
}

// Daily sweep (app/api/cron/api-platform): anything still open after five
// minutes, including purchases interrupted between the debit and the answer.
export async function reconcilePendingBills(admin: AdminClient) {
  const { data } = await admin
    .from("bill_transactions")
    .select("*")
    .in("status", ["processing", "pending"])
    .lt("created_at", new Date(Date.now() - SETTLE_AFTER_MS).toISOString())
    .order("created_at", { ascending: true })
    .limit(200);
  let settled = 0;
  for (const row of (data ?? []) as BillRow[]) {
    const next = await refreshBill(admin, row);
    if (next.status !== row.status) settled++;
  }
  return { checked: data?.length ?? 0, settled };
}

async function findBill(ctx: ApiContext, reference: string) {
  const { data } = await ctx.admin.from("bill_transactions").select("*").eq("org_id", ctx.orgId).eq("environment", ctx.environment).eq("reference", reference).maybeSingle<BillRow>();
  return data;
}

function readCustomer(s: BillService, body: Record<string, unknown>): string {
  if (s.category === "exam") return reqStr(body, "phone", { max: 20 }).replace(/\D/g, "");
  const customerId = reqStr(body, "customerId", { max: 30 }).replace(/\s/g, "");
  if (!/^\d{6,20}$/.test(customerId)) throw validationError("'customerId' must be the phone, meter or smartcard number, digits only.");
  return customerId;
}

export const billsService: ServiceModule = {
  key: "bills",
  routes: [
    {
      method: "GET",
      path: "/services",
      summary: "List the networks, electricity companies and TV providers you can pay",
      query: { category: "airtime | data | electricity | cable | exam" },
      async handler(ctx) {
        const category = ctx.query.get("category");
        return { items: BILL_SERVICES.filter((s) => !category || s.category === category).map((s) => ({ ...s, fee: billFee(s.category), needsPlan: ["data", "cable", "exam"].includes(s.category) })) };
      },
    },
    {
      method: "GET",
      path: "/services/:service/plans",
      summary: "List the plans and prices for a data, cable TV or exam service",
      async handler(ctx) {
        const s = findService(ctx.params.service);
        return { service: s.id, items: await plansFor(ctx, s) };
      },
    },
    {
      method: "POST",
      path: "/verify",
      summary: "Confirm a meter or smartcard number before paying",
      description: "Free. Show the returned name to your customer so they can confirm it. Sandbox: numbers ending in 0 are not found.",
      body: { service: "ikeja-electric", customerId: "1111111111111", meterType: "prepaid" },
      async handler(ctx) {
        const body = await ctx.json();
        const s = findService(reqStr(body, "service", { max: 40 }));
        if (s.category !== "electricity" && s.category !== "cable") throw validationError("Only electricity and cable TV numbers can be verified.");
        const customerId = readCustomer(s, body);
        const meterType = s.category === "electricity" ? oneOf(body, "meterType", ["prepaid", "postpaid"] as const) : undefined;
        const creds = liveOnly(ctx);
        const found = creds
          ? await vtpassVerify(creds, { serviceID: s.id, billersCode: customerId, ...(meterType ? { type: meterType } : {}) })
          : customerId.endsWith("0")
            ? null
            : { customerName: "ADAEZE OKAFOR", address: "12 Allen Avenue, Ikeja", minimumAmount: 500, meterType: meterType ?? null };
        return { valid: !!found, customerId, service: s.id, ...(found ?? {}) };
      },
    },
    {
      method: "POST",
      path: "/purchase",
      summary: "Buy airtime, data, electricity, cable TV or an exam PIN",
      description:
        "'reference' is yours and must be unique: repeating it returns the first purchase and never buys twice, so it is always safe to retry. A 'pending' purchase is still being confirmed; check it with GET /bills/transactions/{reference}. The wallet is refunded automatically only if it fails. Sandbox: customer numbers ending in 0 fail and ending in 9 start as pending.",
      cost: `Face value, plus ₦${WALLET_PRICES.bill_service_fee} on electricity and cable TV`,
      body: { service: "ikeja-electric", customerId: "1111111111111", meterType: "prepaid", amount: 2000, phone: "08031234567", reference: "order_8812" },
      response: { reference: "order_8812", status: "success", token: "1234-5678-9012-3456-7890", units: "42.5 kWh", charged: 2100 },
      async handler(ctx) {
        const body = await ctx.json();
        const reference = reqStr(body, "reference", { max: 80 });
        if (!/^[\w.:-]+$/.test(reference)) throw validationError("'reference' may contain only letters, numbers, dots, dashes, colons and underscores.");
        const s = findService(reqStr(body, "service", { max: 40 }));
        const existing = await findBill(ctx, reference);
        if (existing) return { ...mapBill(await refreshBill(ctx.admin, existing)), duplicate: true };

        const phone = reqStr(body, "phone", { max: 20 }).replace(/\D/g, "");
        const customerId = readCustomer(s, body);
        const quantity = s.category === "exam" ? (num(body, "quantity", { min: 1, max: 10, int: true }) ?? 1) : 1;
        const meterType = s.category === "electricity" ? oneOf(body, "meterType", ["prepaid", "postpaid"] as const) : undefined;
        let variationCode: string | undefined = meterType;
        let faceAmount: number;
        if (s.category === "airtime" || s.category === "electricity") {
          faceAmount = reqNum(body, "amount", { min: MIN_AMOUNT, max: MAX_AMOUNT });
        } else {
          // Plan prices always come from the provider, never from the caller.
          variationCode = reqStr(body, "plan", { max: 80 });
          const plan = (await plansFor(ctx, s)).find((p) => p.code === variationCode);
          if (!plan) throw validationError(`Unknown plan '${variationCode}'. See GET /bills/services/${s.id}/plans.`);
          faceAmount = plan.amount * quantity;
          if (faceAmount > MAX_AMOUNT) throw validationError(`A single purchase can be at most ₦${MAX_AMOUNT.toLocaleString()}.`);
        }

        const creds = liveOnly(ctx);
        const fee = billFee(s.category);
        const { data: inserted, error } = await ctx.admin
          .from("bill_transactions")
          .insert({
            org_id: ctx.orgId,
            environment: ctx.environment,
            reference,
            category: s.category,
            service_id: s.id,
            variation_code: variationCode ?? null,
            customer_id: customerId,
            phone,
            quantity,
            face_amount: faceAmount,
            fee,
            provider: creds ? "vtpass" : "sandbox",
            provider_request_id: vtpassRequestId(crypto.randomBytes(6).toString("hex")),
          })
          .select("*")
          .single<BillRow>();
        if (error?.code === "23505") {
          const race = await findBill(ctx, reference);
          if (race) return { ...mapBill(race), duplicate: true };
        }
        if (error) throw error;

        let charged: number;
        try {
          charged = await ctx.charge(faceAmount + fee, 1, `${s.name} for ${customerId}`);
        } catch (err) {
          // Nothing was bought, so the same reference can be used after a top-up.
          await ctx.admin.from("bill_transactions").delete().eq("id", inserted.id);
          throw err;
        }
        const { data: debited } = await ctx.admin.from("bill_transactions").update({ charged_amount: charged }).eq("id", inserted.id).select("*").single<BillRow>();
        const row: BillRow = { ...(debited ?? inserted), charged_amount: charged };

        if (!creds) {
          const sim = simulateBill(customerId, s.category);
          return mapBill(await settleBill(ctx.admin, row, { ...sim, message: sim.outcome === "failed" ? "Sandbox: customer numbers ending in 0 fail." : null }));
        }
        const result = await vtpassPay(creds, {
          request_id: row.provider_request_id,
          serviceID: s.id,
          phone,
          ...(s.category === "airtime" ? { amount: faceAmount } : {}),
          ...(s.category === "electricity" ? { amount: faceAmount, billersCode: customerId, variation_code: variationCode } : {}),
          ...(s.category === "data" || s.category === "cable" ? { billersCode: customerId, variation_code: variationCode } : {}),
          ...(s.id === "dstv" || s.id === "gotv" ? { subscription_type: "change" } : {}),
          ...(s.category === "exam" ? { variation_code: variationCode, quantity } : {}),
        });
        return mapBill(await settleBill(ctx.admin, row, result));
      },
    },
    {
      method: "GET",
      path: "/transactions/:reference",
      summary: "Get a purchase by your reference",
      description: "Checks with the provider while a purchase is pending, then returns the final status and any token.",
      async handler(ctx) {
        const row = await findBill(ctx, ctx.params.reference);
        if (!row) throw notFound("Bill transaction");
        return mapBill(await refreshBill(ctx.admin, row));
      },
    },
    {
      method: "GET",
      path: "/transactions",
      summary: "List purchases",
      query: { status: "pending | success | failed", category: "airtime | data | electricity | cable | exam", limit: "1–100", offset: "0+" },
      async handler(ctx) {
        const { limit, offset } = pagination(ctx.query);
        let q = ctx.admin
          .from("bill_transactions")
          .select("*", { count: "exact" })
          .eq("org_id", ctx.orgId)
          .eq("environment", ctx.environment)
          .order("created_at", { ascending: false })
          .range(offset, offset + limit - 1);
        const status = ctx.query.get("status");
        if (status) q = status === "pending" ? q.in("status", ["processing", "pending"]) : q.eq("status", status);
        const category = str(Object.fromEntries(ctx.query), "category");
        if (category) q = q.eq("category", category);
        const { data, error, count } = await q;
        if (error) throw error;
        return { items: ((data ?? []) as BillRow[]).map(mapBill), pagination: { limit, offset, total: count ?? 0 } };
      },
    },
  ],
};
