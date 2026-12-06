import "server-only";
import { ApiError, notFound, upstreamError, validationError, type ApiContext, type ServiceModule } from "@/lib/api-platform/types";
import { round2, str } from "@/lib/api-platform/validate";

// Units per 1 USD. Fixed on purpose so sandbox tests are repeatable; these
// are sample figures, not market rates.
const SANDBOX_RATES: Record<string, number> = { USD: 1, NGN: 1500, GBP: 0.8, EUR: 0.9, GHS: 12, KES: 130, ZAR: 18, XOF: 590, CAD: 1.4, CNY: 7.2 };

export function rebase(rates: Record<string, number>, base: string): Record<string, number> {
  const unit = rates[base];
  if (!unit) throw notFound(`Currency '${base}'`);
  return Object.fromEntries(Object.entries(rates).map(([code, rate]) => [code, Number((rate / unit).toPrecision(8))]));
}

// Upstream data refreshes daily, so one fetch an hour per base is plenty.
async function liveRates(base: string) {
  const res = await fetch(`https://v6.exchangerate-api.com/v6/${process.env.EXCHANGE_RATE_API_KEY}/latest/${base}`, {
    next: { revalidate: 3600 },
    signal: AbortSignal.timeout(15_000),
  });
  const body = await res.json().catch(() => null);
  if (body?.["error-type"] === "unsupported-code") throw notFound(`Currency '${base}'`);
  if (!res.ok || body?.result !== "success") throw upstreamError("Exchange rates are temporarily unavailable.", { provider: "exchangerate", status: res.status });
  return { rates: body.conversion_rates as Record<string, number>, updatedAt: (body.time_last_update_utc as string | undefined) ?? null };
}

async function ratesFor(ctx: ApiContext, base: string) {
  if (ctx.sandbox) return { rates: rebase(SANDBOX_RATES, base), updatedAt: null };
  if (!process.env.EXCHANGE_RATE_API_KEY) throw new ApiError(503, "provider_not_configured", "Exchange rates are not available yet. Contact support.");
  return liveRates(base);
}

function currency(value: string | null | undefined, field: string, fallback?: string): string {
  const code = (value ?? fallback ?? "").toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) throw validationError(`'${field}' must be a 3-letter currency code such as NGN or USD.`);
  return code;
}

export const fxService: ServiceModule = {
  key: "fx",
  routes: [
    {
      method: "GET",
      path: "/rates",
      summary: "Get the latest exchange rates",
      query: { base: "Base currency, default NGN", symbols: "Optional comma-separated list, e.g. USD,GBP" },
      async handler(ctx) {
        const base = currency(ctx.query.get("base"), "base", "NGN");
        const { rates, updatedAt } = await ratesFor(ctx, base);
        const symbols = str(Object.fromEntries(ctx.query), "symbols")?.toUpperCase().split(",").map((s) => s.trim());
        const picked = symbols ? Object.fromEntries(symbols.filter((s) => s in rates).map((s) => [s, rates[s]])) : rates;
        return { base, rates: picked, updatedAt, type: "reference", ...(ctx.sandbox ? { sandbox: true } : {}) };
      },
    },
    {
      method: "GET",
      path: "/convert",
      summary: "Convert an amount between currencies",
      query: { from: "Currency to convert from, e.g. USD", to: "Currency to convert to, e.g. NGN", amount: "Amount to convert" },
      async handler(ctx) {
        const from = currency(ctx.query.get("from"), "from");
        const to = currency(ctx.query.get("to"), "to");
        const amount = Number(ctx.query.get("amount"));
        if (!Number.isFinite(amount) || amount <= 0) throw validationError("'amount' must be a number above 0.");
        const { rates, updatedAt } = await ratesFor(ctx, from);
        const rate = rates[to];
        if (!rate) throw notFound(`Currency '${to}'`);
        return { from, to, amount, rate, result: round2(amount * rate), updatedAt, type: "reference", ...(ctx.sandbox ? { sandbox: true } : {}) };
      },
    },
  ],
};
