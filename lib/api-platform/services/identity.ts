import "server-only";
import { ApiError, notFound, validationError, type ApiContext, type ServiceModule } from "@/lib/api-platform/types";
import { email, isUuid, maskId, num, oneOf, pagination, phone, reqStr, str } from "@/lib/api-platform/validate";
import { requireConsent } from "@/lib/api-platform/connections";
import { compareFaces, premblyConfigured, readDocument } from "@/lib/api-platform/providers/prembly";
import { smileCreds, startEnhancedKyc } from "@/lib/api-platform/providers/smile-id";
import { WALLET_PRICES, type WalletPriceKey } from "@/lib/api-platform/plans";
import { dojahCreds, dojahGet } from "@/lib/api-platform/providers/dojah";
import { paystackKeyFor, resolveAccount } from "@/lib/api-platform/providers/paystack-api";

// Identity results are returned to the caller but only the match outcome
// (never names, DOB, photos) is stored — NDPA data minimisation.

function normalizeName(s: string | null | undefined) {
  return (s ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();
}

// Token-overlap similarity tolerant of middle names and ordering.
export function nameScore(a: string | null | undefined, b: string | null | undefined): number | null {
  const x = normalizeName(a), y = normalizeName(b);
  if (!x || !y) return null;
  if (x === y) return 100;
  const tx = new Set(x.split(" ")), ty = new Set(y.split(" "));
  const shared = [...tx].filter((t) => ty.has(t)).length;
  return Math.round((shared / Math.min(tx.size, ty.size)) * 100);
}

function sameDate(a: string | null | undefined, b: string | null | undefined): boolean | null {
  if (!a || !b) return null;
  const d = (s: string) => {
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/) ?? s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})/);
    if (!m) return s;
    return m[1].length === 4 ? `${m[1]}-${m[2]}-${m[3]}` : `${m[3]}-${m[2]}-${m[1]}`;
  };
  return d(a) === d(b);
}

interface Claimed {
  firstName?: string;
  lastName?: string;
  dateOfBirth?: string;
}

function readClaimed(body: Record<string, unknown>): Claimed {
  const dob = str(body, "dateOfBirth", { max: 10 });
  if (dob && !/^\d{4}-\d{2}-\d{2}$/.test(dob)) throw validationError("'dateOfBirth' must be YYYY-MM-DD.");
  return { firstName: str(body, "firstName", { max: 80 }), lastName: str(body, "lastName", { max: 80 }), dateOfBirth: dob };
}

function compare(claimed: Claimed, record: { first_name?: string; last_name?: string; middle_name?: string; date_of_birth?: string }) {
  const first = nameScore(claimed.firstName, record.first_name) ?? nameScore(claimed.firstName, record.middle_name);
  const last = nameScore(claimed.lastName, record.last_name);
  const dob = sameDate(claimed.dateOfBirth, record.date_of_birth);
  const checks = [first !== null ? first >= 80 : null, last !== null ? last >= 80 : null, dob].filter((c) => c !== null);
  return { firstName: first, lastName: last, dateOfBirth: dob, matched: checks.length === 0 ? null : checks.every(Boolean) };
}

// Deterministic sandbox identities: numbers ending in 0 are "not found",
// everything else returns this record.
const SANDBOX_PERSON = { first_name: "Adaeze", middle_name: "Chioma", last_name: "Okafor", date_of_birth: "1994-03-12", gender: "Female", phone_number: "08031234567" };

async function record(ctx: ApiContext, type: string, idValue: string, status: "verified" | "mismatch" | "not_found" | "error", match: unknown, cost: number, reference?: string) {
  const { data } = await ctx.admin
    .from("kyc_checks")
    .insert({ org_id: ctx.orgId, environment: ctx.environment, check_type: type, id_masked: maskId(idValue, 3), status, match, cost, reference: reference ?? null })
    .select("id, created_at")
    .single();
  return { checkId: data?.id ?? null, createdAt: data?.created_at ?? null };
}

// Photos pass straight through to the provider and are never stored.
function readImage(body: Record<string, unknown>, field: string) {
  const image = reqStr(body, field, { min: 100, max: 8_000_000 });
  return image.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, "");
}

async function chargedCheck<T>(ctx: ApiContext, price: WalletPriceKey, label: string, call: () => Promise<T>): Promise<{ result: T; cost: number }> {
  const cost = await ctx.charge(price, 1, label);
  try {
    return { result: await call(), cost };
  } catch (err) {
    await ctx.refund(cost, `${label} failed — refunded`);
    throw err;
  }
}

const DOC_TYPES = { passport: "PP", drivers_license: "DL", national_id: "ID", residence_permit: "RP", utility_bill: "UB" } as const;

async function lookup(
  ctx: ApiContext,
  opts: { type: string; price: WalletPriceKey; idValue: string; path: string; params: Record<string, string | undefined>; claimed: Claimed; reference?: string; validateOnly?: boolean },
) {
  const creds = dojahCreds(ctx.environment);
  let entity: Record<string, any> | null;
  let cost = 0;
  if (!creds) {
    if (!ctx.sandbox) throw new ApiError(503, "provider_not_configured", "Identity verification is not available yet. Contact support.");
    entity = opts.idValue.endsWith("0") ? null : SANDBOX_PERSON;
  } else {
    cost = await ctx.charge(opts.price, 1, `${opts.type.toUpperCase()} check`);
    try {
      entity = await dojahGet(creds, opts.path, opts.params);
    } catch (err) {
      await ctx.refund(cost, `${opts.type.toUpperCase()} check failed — refunded`);
      throw err;
    }
  }
  if (!entity) {
    const saved = await record(ctx, opts.type, opts.idValue, "not_found", {}, cost, opts.reference);
    return { ...saved, type: opts.type, status: "not_found", found: false, cost };
  }

  // BVN validate returns per-field verdicts instead of the record itself.
  if (opts.validateOnly) {
    const v = entity as Record<string, { status?: boolean; confidence_value?: number }>;
    const match = {
      firstName: v.first_name?.confidence_value ?? null,
      lastName: v.last_name?.confidence_value ?? null,
      dateOfBirth: v.dob?.status ?? null,
      matched: [v.first_name?.status, v.last_name?.status, v.dob?.status].filter((s) => s !== undefined).every(Boolean),
    };
    const status = (entity as any).bvn?.status === false ? "not_found" : match.matched ? "verified" : "mismatch";
    const saved = await record(ctx, opts.type, opts.idValue, status, match, cost, opts.reference);
    return { ...saved, type: opts.type, status, found: status !== "not_found", match, cost };
  }

  const match = compare(opts.claimed, entity);
  const status = match.matched === false ? "mismatch" : "verified";
  const saved = await record(ctx, opts.type, opts.idValue, status, match, cost, opts.reference);
  return {
    ...saved,
    type: opts.type,
    status,
    found: true,
    match,
    person: {
      firstName: entity.first_name ?? null,
      middleName: entity.middle_name ?? null,
      lastName: entity.last_name ?? null,
      dateOfBirth: entity.date_of_birth ?? null,
      gender: entity.gender ?? null,
      phone: entity.phone_number ?? entity.msisdn ?? null,
      ...(entity.photo ? { photo: entity.photo } : {}),
    },
    cost,
  };
}

export const identityService: ServiceModule = {
  key: "identity",
  routes: [
    {
      method: "POST",
      path: "/nin",
      summary: "Verify a National Identification Number (NIN)",
      description: "Returns the NIMC record and, if you pass names/date of birth, a match score. Sandbox: any NIN works; ones ending in 0 return not_found.",
      cost: `₦${WALLET_PRICES.kyc_nin}`,
      body: { nin: "70123456789", firstName: "Adaeze", lastName: "Okafor", dateOfBirth: "1994-03-12", reference: "user_8812" },
      async handler(ctx) {
        const body = await ctx.json();
        const nin = reqStr(body, "nin", { max: 11 });
        if (!/^\d{11}$/.test(nin)) throw validationError("'nin' must be 11 digits.");
        return lookup(ctx, { type: "nin", price: "kyc_nin", idValue: nin, path: "/api/v1/kyc/nin", params: { nin }, claimed: readClaimed(body), reference: str(body, "reference", { max: 120 }) });
      },
    },
    {
      method: "POST",
      path: "/bvn",
      summary: "Validate a Bank Verification Number (BVN)",
      description: "Confirms the BVN exists and scores the names and date of birth you send against it. BVN details are never returned.",
      cost: `₦${WALLET_PRICES.kyc_bvn}`,
      body: { bvn: "22222222222", firstName: "Adaeze", lastName: "Okafor", dateOfBirth: "1994-03-12" },
      async handler(ctx) {
        const body = await ctx.json();
        const bvn = reqStr(body, "bvn", { max: 11 });
        if (!/^\d{11}$/.test(bvn)) throw validationError("'bvn' must be 11 digits.");
        const claimed = readClaimed(body);
        if (!claimed.firstName && !claimed.lastName && !claimed.dateOfBirth) throw validationError("Send at least one of firstName, lastName or dateOfBirth to validate against.");
        if (!dojahCreds(ctx.environment) && ctx.sandbox) {
          // Simulated: score against the sandbox identity, but like the live
          // endpoint never return the BVN holder's details.
          const result: Record<string, unknown> = await lookup(ctx, { type: "bvn", price: "kyc_bvn", idValue: bvn, path: "", params: {}, claimed, reference: str(body, "reference", { max: 120 }) });
          delete result.person;
          return result;
        }
        return lookup(ctx, {
          type: "bvn",
          price: "kyc_bvn",
          idValue: bvn,
          path: "/api/v1/kyc/bvn",
          params: { bvn, first_name: claimed.firstName, last_name: claimed.lastName, dob: claimed.dateOfBirth },
          claimed,
          reference: str(body, "reference", { max: 120 }),
          validateOnly: true,
        });
      },
    },
    {
      method: "POST",
      path: "/phone",
      summary: "Look up who a phone number is registered to",
      cost: `₦${WALLET_PRICES.kyc_phone}`,
      body: { phone: "08031234567", firstName: "Adaeze", lastName: "Okafor" },
      async handler(ctx) {
        const body = await ctx.json();
        const raw = reqStr(body, "phone", { max: 20 }).replace(/\D/g, "");
        const local = raw.startsWith("234") ? `0${raw.slice(3)}` : raw;
        if (!/^0\d{10}$/.test(local)) throw validationError("'phone' must be a Nigerian number, e.g. 08031234567.");
        return lookup(ctx, { type: "phone", price: "kyc_phone", idValue: local, path: "/api/v1/kyc/phone_number/basic", params: { phone_number: local }, claimed: readClaimed(body), reference: str(body, "reference", { max: 120 }) });
      },
    },
    {
      method: "POST",
      path: "/bank-account",
      summary: "Verify a bank account's name",
      description: "Resolves the account name and scores it against the name you expect.",
      cost: `₦${WALLET_PRICES.kyc_bank_account}`,
      body: { accountNumber: "0123456789", bankCode: "058", name: "Adaeze Okafor" },
      async handler(ctx) {
        const body = await ctx.json();
        const accountNumber = reqStr(body, "accountNumber", { max: 10 });
        if (!/^\d{10}$/.test(accountNumber)) throw validationError("'accountNumber' must be 10 digits.");
        const bankCode = reqStr(body, "bankCode", { max: 10 });
        const expected = str(body, "name", { max: 200 });
        const key = paystackKeyFor(ctx.environment);
        let accountName: string | null = null;
        let cost = 0;
        if (!key) {
          if (!ctx.sandbox) throw new ApiError(503, "provider_not_configured", "Bank verification is not available yet.");
          accountName = accountNumber.endsWith("0") ? null : "ADAEZE CHIOMA OKAFOR";
        } else {
          cost = await ctx.charge("kyc_bank_account", 1, "Bank account check");
          try {
            accountName = (await resolveAccount(key, accountNumber, bankCode)).accountName;
          } catch (err) {
            if (err instanceof ApiError && err.status === 502) accountName = null;
            else {
              await ctx.refund(cost, "Bank check failed — refunded");
              throw err;
            }
          }
        }
        const score = expected ? nameScore(expected, accountName) : null;
        const status = !accountName ? "not_found" : score !== null && score < 80 ? "mismatch" : "verified";
        const saved = await record(ctx, "bank_account", accountNumber, status, { name: score }, cost, str(body, "reference", { max: 120 }));
        return { ...saved, type: "bank_account", status, found: !!accountName, accountName, bankCode, match: { name: score }, cost };
      },
    },
    {
      method: "POST",
      path: "/cac",
      summary: "Verify a registered business (CAC)",
      cost: `₦${WALLET_PRICES.kyc_cac}`,
      body: { rcNumber: "1234567", companyType: "COMPANY", companyName: "Eze Stores Limited" },
      async handler(ctx) {
        const body = await ctx.json();
        const rcNumber = reqStr(body, "rcNumber", { max: 20 }).replace(/^(RC|BN|IT)/i, "");
        const companyType = oneOf(body, "companyType", ["BUSINESS_NAME", "COMPANY", "INCORPORATED_TRUSTEES", "LIMITED_PARTNERSHIP", "LIMITED_LIABILITY_PARTNERSHIP"] as const, "COMPANY");
        const expected = str(body, "companyName", { max: 200 });
        const creds = dojahCreds(ctx.environment);
        let entity: Record<string, any> | null;
        let cost = 0;
        if (!creds) {
          if (!ctx.sandbox) throw new ApiError(503, "provider_not_configured", "Business verification is not available yet.");
          entity = rcNumber.endsWith("0") ? null : { company_name: "EZE STORES LIMITED", type_of_company: companyType, status: "ACTIVE", rc_number: rcNumber, state: "LAGOS", city: "IKEJA" };
        } else {
          cost = await ctx.charge("kyc_cac", 1, "CAC check");
          try {
            entity = await dojahGet(creds, "/api/v1/kyc/cac/basic", { rc_number: rcNumber, company_type: companyType });
          } catch (err) {
            await ctx.refund(cost, "CAC check failed — refunded");
            throw err;
          }
        }
        if (!entity) {
          const saved = await record(ctx, "cac", rcNumber, "not_found", {}, cost);
          return { ...saved, type: "cac", status: "not_found", found: false, cost };
        }
        const score = expected ? nameScore(expected, entity.company_name) : null;
        const status = score !== null && score < 80 ? "mismatch" : "verified";
        const saved = await record(ctx, "cac", rcNumber, status, { companyName: score }, cost, str(body, "reference", { max: 120 }));
        return {
          ...saved,
          type: "cac",
          status,
          found: true,
          match: { companyName: score },
          company: { name: entity.company_name, type: entity.type_of_company, status: entity.status, rcNumber: entity.rc_number, state: entity.state, city: entity.city, lga: entity.lga ?? null },
          cost,
        };
      },
    },
    {
      method: "POST",
      path: "/face-match",
      summary: "Compare a selfie with an ID photo",
      description:
        "Send two photos as base64. 'consent' must be true: you confirm the person agreed to this check. Photos are not stored. Sandbox: any two images match, unless 'threshold' is above 96.",
      cost: `₦${WALLET_PRICES.kyc_face}`,
      body: { selfie: "<base64 image>", idPhoto: "<base64 image>", threshold: 80, consent: true, reference: "user_8812" },
      async handler(ctx) {
        const body = await ctx.json();
        requireConsent(body);
        const selfie = readImage(body, "selfie");
        const idPhoto = readImage(body, "idPhoto");
        const threshold = num(body, "threshold", { min: 50, max: 100 }) ?? 80;
        const reference = str(body, "reference", { max: 120 });
        let confidence = 96;
        let matched = true;
        let cost = 0;
        if (!ctx.sandbox) {
          if (!premblyConfigured()) throw new ApiError(503, "provider_not_configured", "Face matching is not available yet. Contact support.");
          const check = await chargedCheck(ctx, "kyc_face", "Face match", () => compareFaces(selfie, idPhoto));
          ({ confidence, matched } = check.result);
          cost = check.cost;
        }
        const status = matched && confidence >= threshold ? "verified" : "mismatch";
        const saved = await record(ctx, "face", reference ?? "face", status, { confidence, threshold }, cost, reference);
        return { ...saved, type: "face", status, confidence, threshold, cost, ...(ctx.sandbox ? { sandbox: true } : {}) };
      },
    },
    {
      method: "POST",
      path: "/document",
      summary: "Check an ID document from a photo",
      description: "Reads a passport, driver's licence, ID card, residence permit or utility bill. 'consent' must be true. The photo and details are not stored. Sandbox: returns a sample document.",
      cost: `₦${WALLET_PRICES.kyc_document}`,
      body: { image: "<base64 image>", country: "NG", type: "passport", consent: true, reference: "user_8812" },
      async handler(ctx) {
        const body = await ctx.json();
        requireConsent(body);
        const image = readImage(body, "image");
        const country = reqStr(body, "country", { max: 2 }).toUpperCase();
        if (!/^[A-Z]{2}$/.test(country)) throw validationError("'country' must be a 2-letter country code, e.g. NG.");
        const type = oneOf(body, "type", Object.keys(DOC_TYPES) as (keyof typeof DOC_TYPES)[]);
        const reference = str(body, "reference", { max: 120 });
        let verified = true;
        let document: Record<string, any> | null = { fullName: "ADAEZE CHIOMA OKAFOR", documentNumber: "A12345678", documentCountry: country, expirationDate: "2030-03-11" };
        let cost = 0;
        if (!ctx.sandbox) {
          if (!premblyConfigured()) throw new ApiError(503, "provider_not_configured", "Document checks are not available yet. Contact support.");
          const check = await chargedCheck(ctx, "kyc_document", "Document check", () => readDocument({ image, country, type: DOC_TYPES[type] }));
          ({ verified, document } = check.result);
          cost = check.cost;
        }
        const status = verified ? "verified" : "mismatch";
        const saved = await record(ctx, "document", String(document?.documentNumber ?? type), status, { documentType: type, country }, cost, reference);
        return {
          ...saved,
          type: "document",
          status,
          document: document && { fullName: document.fullName ?? null, documentNumber: document.documentNumber ?? null, country: document.documentCountry ?? country, expiryDate: document.expirationDate ?? null },
          cost,
          ...(ctx.sandbox ? { sandbox: true } : {}),
        };
      },
    },
    {
      method: "POST",
      path: "/international",
      summary: "Verify an ID from another African country",
      description:
        "For example Ghana, Kenya or South Africa. Send an email or phone number too. 'consent' must be true. Live checks start as 'pending' and finish within minutes: read the result from GET /identity/checks/{id}. Sandbox: finishes at once, and ID numbers ending in 0 are not found.",
      cost: `₦${WALLET_PRICES.kyc_international} (refunded if the check can't give a result)`,
      body: { country: "GH", idType: "PASSPORT", idNumber: "G1234567", firstName: "Kwame", lastName: "Mensah", email: "kwame@example.com", consent: true, reference: "user_8812" },
      async handler(ctx) {
        const body = await ctx.json();
        requireConsent(body);
        const country = reqStr(body, "country", { max: 2 }).toUpperCase();
        if (!/^[A-Z]{2}$/.test(country)) throw validationError("'country' must be a 2-letter country code, e.g. GH.");
        const idType = reqStr(body, "idType", { max: 40 }).toUpperCase();
        const idNumber = reqStr(body, "idNumber", { max: 40 });
        const firstName = reqStr(body, "firstName", { max: 80 });
        const lastName = reqStr(body, "lastName", { max: 80 });
        const contactEmail = email(body, "email");
        const contactPhone = phone(body, "phone");
        if (!contactEmail && !contactPhone) throw validationError("Send 'email' or 'phone'.");
        const reference = str(body, "reference", { max: 120 });
        const creds = smileCreds(ctx.environment);
        if (!creds) {
          if (!ctx.sandbox) throw new ApiError(503, "provider_not_configured", "International ID checks are not available yet. Contact support.");
          const status = idNumber.endsWith("0") ? "not_found" : "verified";
          const saved = await record(ctx, "international", idNumber, status, { country, idType }, 0, reference);
          return { ...saved, type: "international", status, country, idType, cost: 0, sandbox: true };
        }
        const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.royalinventra.com.ng";
        const { result, cost } = await chargedCheck(ctx, "kyc_international", "International ID check", () =>
          startEnhancedKyc(creds, { country, idType, idNumber, firstName, lastName, email: contactEmail, phone: contactPhone ? `+${contactPhone}` : undefined, callbackUrl: `${siteUrl}/api/webhooks/smile-id`, privacyUrl: `${siteUrl}/privacy` }),
        );
        const { data, error } = await ctx.admin
          .from("kyc_checks")
          .insert({ org_id: ctx.orgId, environment: ctx.environment, check_type: "international", id_masked: maskId(idNumber, 3), status: "pending", match: { country, idType }, cost, reference: reference ?? null, provider_job_id: result.jobId })
          .select("id, created_at")
          .single();
        if (error) throw error;
        return { checkId: data.id, createdAt: data.created_at, type: "international", status: "pending", country, idType, cost };
      },
    },
    {
      method: "GET",
      path: "/checks/:id",
      summary: "Get a verification check",
      async handler(ctx) {
        if (!isUuid(ctx.params.id)) throw notFound("Check");
        const { data } = await ctx.admin
          .from("kyc_checks")
          .select("id, check_type, id_masked, status, match, cost, reference, created_at")
          .eq("org_id", ctx.orgId)
          .eq("environment", ctx.environment)
          .eq("id", ctx.params.id)
          .maybeSingle();
        if (!data) throw notFound("Check");
        return { id: data.id, type: data.check_type, idNumber: data.id_masked, status: data.status, match: data.match, cost: Number(data.cost), reference: data.reference, createdAt: data.created_at };
      },
    },
    {
      method: "GET",
      path: "/checks",
      summary: "List past verification checks",
      query: { type: "nin | bvn | phone | bank_account | cac | face | document | international", status: "pending | verified | mismatch | not_found | error", limit: "1–100", offset: "0+" },
      async handler(ctx) {
        const { limit, offset } = pagination(ctx.query);
        let q = ctx.admin
          .from("kyc_checks")
          .select("id, check_type, id_masked, status, match, cost, reference, created_at", { count: "exact" })
          .eq("org_id", ctx.orgId)
          .eq("environment", ctx.environment)
          .order("created_at", { ascending: false })
          .range(offset, offset + limit - 1);
        const type = ctx.query.get("type");
        if (type) q = q.eq("check_type", type);
        const status = ctx.query.get("status");
        if (status) q = q.eq("status", status);
        const { data, error, count } = await q;
        if (error) throw error;
        return {
          items: (data ?? []).map((c) => ({ id: c.id, type: c.check_type, idNumber: c.id_masked, status: c.status, match: c.match, cost: Number(c.cost), reference: c.reference, createdAt: c.created_at })),
          pagination: { limit, offset, total: count ?? 0 },
        };
      },
    },
  ],
};
