import "server-only";
import { upstreamError } from "@/lib/api-platform/types";
import type { ApiEnvironment } from "@/lib/api-platform/plans";

// Paystack calls made on behalf of API customers. Separate from
// lib/paystack.ts (Inventra's own subscription billing) because these pick
// the key by environment: live keys use PAYSTACK_SECRET_KEY, sandbox keys
// use PAYSTACK_TEST_SECRET_KEY (Paystack's own test mode) when it's set.

const BASE_URL = "https://api.paystack.co";

export function paystackKeyFor(env: ApiEnvironment): string | null {
  return (env === "live" ? process.env.PAYSTACK_SECRET_KEY : process.env.PAYSTACK_TEST_SECRET_KEY) || null;
}

async function call<T>(key: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...init?.headers },
    signal: AbortSignal.timeout(20_000),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || body?.status === false) {
    throw upstreamError(body?.message ?? `Payment provider error (${res.status}).`, { provider: "paystack", status: res.status });
  }
  return body.data as T;
}

export interface Bank {
  name: string;
  code: string;
  slug: string;
  type: string;
}

const bankCache: { at: number; banks: Bank[] } = { at: 0, banks: [] };
export async function listBanks(key: string): Promise<Bank[]> {
  if (bankCache.banks.length && Date.now() - bankCache.at < 6 * 3_600_000) return bankCache.banks;
  const data = await call<{ name: string; code: string; slug: string; type: string; active: boolean }[]>(key, "/bank?country=nigeria&perPage=200");
  bankCache.banks = data.filter((b) => b.active).map((b) => ({ name: b.name, code: b.code, slug: b.slug, type: b.type }));
  bankCache.at = Date.now();
  return bankCache.banks;
}

export async function resolveAccount(key: string, accountNumber: string, bankCode: string) {
  const data = await call<{ account_number: string; account_name: string }>(
    key,
    `/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`,
  );
  return { accountNumber: data.account_number, accountName: data.account_name };
}

export async function createSubaccount(
  key: string,
  input: { businessName: string; bankCode: string; accountNumber: string; description?: string; email?: string },
) {
  const data = await call<{ subaccount_code: string; business_name: string; settlement_bank: string; account_number: string; account_name?: string }>(key, "/subaccount", {
    method: "POST",
    body: JSON.stringify({
      business_name: input.businessName,
      settlement_bank: input.bankCode,
      account_number: input.accountNumber,
      // Our cut is taken per transaction via transaction_charge, not as a
      // standing percentage.
      percentage_charge: 0,
      description: input.description,
      primary_contact_email: input.email,
    }),
  });
  return data;
}

export async function initializeSplitTransaction(
  key: string,
  input: { email: string; amountKobo: number; reference: string; callbackUrl?: string; subaccount: string; platformFeeKobo: number; metadata: Record<string, unknown>; channels?: string[] },
) {
  return call<{ authorization_url: string; access_code: string; reference: string }>(key, "/transaction/initialize", {
    method: "POST",
    body: JSON.stringify({
      email: input.email,
      amount: input.amountKobo,
      currency: "NGN",
      reference: input.reference,
      callback_url: input.callbackUrl,
      subaccount: input.subaccount,
      transaction_charge: input.platformFeeKobo,
      // The merchant (subaccount) bears Paystack's processing fee.
      bearer: "subaccount",
      metadata: input.metadata,
      ...(input.channels ? { channels: input.channels } : {}),
    }),
  });
}

export async function verifyTransaction(key: string, reference: string) {
  return call<{ status: string; reference: string; amount: number; currency: string; channel: string; paid_at: string | null; gateway_response: string; customer: { email: string } }>(
    key,
    `/transaction/verify/${encodeURIComponent(reference)}`,
  );
}

export async function lookupCardBin(bin: string): Promise<{ brand: string; countryCode: string; cardType: string; bank: string } | null> {
  const key = process.env.PAYSTACK_SECRET_KEY;
  if (!key) return null;
  const data = await call<{ brand: string; country_code: string; card_type: string; bank: string }>(key, `/decision/bin/${encodeURIComponent(bin.slice(0, 6))}`);
  return { brand: data.brand?.toLowerCase(), countryCode: data.country_code, cardType: data.card_type?.toLowerCase(), bank: data.bank };
}

// ---------------------------------------------------------------------------
// Dedicated virtual accounts (automatic transfer confirmation for shops).
// Paystack must have Dedicated Virtual Accounts enabled on the integration;
// until then these calls fail with Paystack's own message.
// ---------------------------------------------------------------------------

export async function upsertDvaCustomer(
  key: string,
  input: { email: string; firstName: string; lastName: string; phone: string; metadata: Record<string, unknown> },
): Promise<{ customer_code: string }> {
  const created = await call<{ customer_code: string }>(key, "/customer", {
    method: "POST",
    body: JSON.stringify({ email: input.email, first_name: input.firstName, last_name: input.lastName, phone: input.phone, metadata: input.metadata }),
  });
  // An existing customer is returned unchanged, so make sure the names and
  // phone (both required for a Nigerian dedicated account) are on it.
  await call(key, `/customer/${encodeURIComponent(created.customer_code)}`, {
    method: "PUT",
    body: JSON.stringify({ first_name: input.firstName, last_name: input.lastName, phone: input.phone }),
  });
  return created;
}

export interface DedicatedAccount {
  id: number;
  account_name: string;
  account_number: string;
  bank: { name: string; slug: string };
}

export async function createDedicatedAccount(key: string, input: { customerCode: string; subaccount: string }): Promise<DedicatedAccount> {
  return call<DedicatedAccount>(key, "/dedicated_account", {
    method: "POST",
    body: JSON.stringify({
      customer: input.customerCode,
      preferred_bank: process.env.PAYSTACK_DVA_BANK || "wema-bank",
      subaccount: input.subaccount,
    }),
  });
}

// For checking a shop's account number for payments ourselves, when a
// webhook was lost: the customer's numeric id, then its recent successes.
export async function getCustomerId(key: string, customerCode: string): Promise<number> {
  const c = await call<{ id: number }>(key, `/customer/${encodeURIComponent(customerCode)}`);
  return c.id;
}

export async function listSuccessfulTransactions(key: string, input: { customerId: number; fromIso: string }): Promise<Record<string, unknown>[]> {
  const q = new URLSearchParams({ customer: String(input.customerId), status: "success", from: input.fromIso, perPage: "100" });
  return call<Record<string, unknown>[]>(key, `/transaction?${q}`);
}
