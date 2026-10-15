import "server-only";
import { notFound, validationError, type ServiceModule } from "@/lib/api-platform/types";
import { arr, bool, num, oneOf, reqNum, str } from "@/lib/api-platform/validate";

// Statutory rates as published by each revenue authority. `reviewedAt` is
// when this table was last checked — re-verify before relying on it for a
// filing, and update here when a Finance Act changes a rate.
interface TaxComponent {
  code: string;
  name: string;
  rate: number;
  // Ghana-style levies are charged on the pre-VAT value and then included in
  // the VAT base; 'compound' marks those that VAT is applied on top of.
  compound?: boolean;
}

interface CountryTax {
  country: string;
  name: string;
  currency: string;
  authority: string;
  reviewedAt: string;
  components: TaxComponent[];
  exemptCategories: string[];
  zeroRatedCategories: string[];
  withholding?: Record<string, { rate: number; description: string }>;
}

const TAX_TABLE: Record<string, CountryTax> = {
  NG: {
    country: "NG",
    name: "Nigeria",
    currency: "NGN",
    authority: "Nigeria Revenue Service (formerly FIRS)",
    reviewedAt: "2026-10-01",
    components: [{ code: "VAT", name: "Value Added Tax", rate: 7.5 }],
    exemptCategories: ["basic_food", "medical", "pharmaceutical", "educational_books", "baby_products", "agricultural_inputs", "sanitary_products", "rent", "public_transport", "financial_services"],
    zeroRatedCategories: ["exports", "humanitarian_donor_funded"],
    withholding: {
      contract_supply: { rate: 5, description: "Contracts and supplies (companies)" },
      consultancy: { rate: 10, description: "Consultancy, technical and professional services" },
      rent: { rate: 10, description: "Rent and lease of property" },
      commission: { rate: 10, description: "Commissions and brokerage" },
      dividend: { rate: 10, description: "Dividends, interest and royalties" },
      director_fees: { rate: 15, description: "Directors' fees" },
    },
  },
  GH: {
    country: "GH",
    name: "Ghana",
    currency: "GHS",
    authority: "Ghana Revenue Authority",
    reviewedAt: "2026-10-01",
    components: [
      { code: "NHIL", name: "National Health Insurance Levy", rate: 2.5, compound: true },
      { code: "GETFUND", name: "GETFund Levy", rate: 2.5, compound: true },
      { code: "VAT", name: "Value Added Tax", rate: 15 },
    ],
    exemptCategories: ["basic_food", "medical", "educational_books", "agricultural_inputs"],
    zeroRatedCategories: ["exports"],
    withholding: {
      contract_supply: { rate: 3, description: "Supply of goods" },
      consultancy: { rate: 7.5, description: "Supply of services" },
      rent: { rate: 8, description: "Rent (commercial)" },
    },
  },
  KE: { country: "KE", name: "Kenya", currency: "KES", authority: "Kenya Revenue Authority", reviewedAt: "2026-10-01", components: [{ code: "VAT", name: "Value Added Tax", rate: 16 }], exemptCategories: ["basic_food", "medical", "educational_books", "agricultural_inputs"], zeroRatedCategories: ["exports"], withholding: { consultancy: { rate: 5, description: "Professional and management fees (residents)" }, rent: { rate: 10, description: "Rent (residential, monthly)" } } },
  ZA: { country: "ZA", name: "South Africa", currency: "ZAR", authority: "South African Revenue Service", reviewedAt: "2026-10-01", components: [{ code: "VAT", name: "Value Added Tax", rate: 15 }], exemptCategories: ["financial_services", "public_transport", "rent"], zeroRatedCategories: ["basic_food", "exports"] },
  RW: { country: "RW", name: "Rwanda", currency: "RWF", authority: "Rwanda Revenue Authority", reviewedAt: "2026-10-01", components: [{ code: "VAT", name: "Value Added Tax", rate: 18 }], exemptCategories: ["basic_food", "medical", "educational_books"], zeroRatedCategories: ["exports"] },
  UG: { country: "UG", name: "Uganda", currency: "UGX", authority: "Uganda Revenue Authority", reviewedAt: "2026-10-01", components: [{ code: "VAT", name: "Value Added Tax", rate: 18 }], exemptCategories: ["basic_food", "medical", "educational_books", "agricultural_inputs"], zeroRatedCategories: ["exports"] },
  TZ: { country: "TZ", name: "Tanzania", currency: "TZS", authority: "Tanzania Revenue Authority", reviewedAt: "2026-10-01", components: [{ code: "VAT", name: "Value Added Tax", rate: 18 }], exemptCategories: ["basic_food", "medical", "educational_books", "agricultural_inputs"], zeroRatedCategories: ["exports"] },
  EG: { country: "EG", name: "Egypt", currency: "EGP", authority: "Egyptian Tax Authority", reviewedAt: "2026-10-01", components: [{ code: "VAT", name: "Value Added Tax", rate: 14 }], exemptCategories: ["basic_food", "medical", "educational_books"], zeroRatedCategories: ["exports"] },
  CI: { country: "CI", name: "Côte d'Ivoire", currency: "XOF", authority: "Direction Générale des Impôts", reviewedAt: "2026-10-01", components: [{ code: "TVA", name: "Taxe sur la valeur ajoutée", rate: 18 }], exemptCategories: ["basic_food", "medical", "educational_books"], zeroRatedCategories: ["exports"] },
  SN: { country: "SN", name: "Senegal", currency: "XOF", authority: "Direction Générale des Impôts et des Domaines", reviewedAt: "2026-10-01", components: [{ code: "TVA", name: "Taxe sur la valeur ajoutée", rate: 18 }], exemptCategories: ["basic_food", "medical", "educational_books"], zeroRatedCategories: ["exports"] },
  CM: { country: "CM", name: "Cameroon", currency: "XAF", authority: "Direction Générale des Impôts", reviewedAt: "2026-10-01", components: [{ code: "TVA", name: "Taxe sur la valeur ajoutée", rate: 19.25 }], exemptCategories: ["basic_food", "medical", "educational_books"], zeroRatedCategories: ["exports"] },
};

// Effective rate of all components on a net amount (handles compound levies).
function effectiveRate(components: TaxComponent[]): number {
  const levies = components.filter((c) => c.compound).reduce((s, c) => s + c.rate, 0);
  const vat = components.filter((c) => !c.compound).reduce((s, c) => s + c.rate, 0);
  return levies / 100 + (1 + levies / 100) * (vat / 100);
}

function breakdown(net: number, components: TaxComponent[]) {
  const levyTotal = components.filter((c) => c.compound).reduce((s, c) => s + (net * c.rate) / 100, 0);
  return components.map((c) => ({
    code: c.code,
    name: c.name,
    rate: c.rate,
    amount: c.compound ? (net * c.rate) / 100 : ((net + levyTotal) * c.rate) / 100,
  }));
}

const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export interface TaxLineInput {
  description?: string;
  unitPrice: number;
  quantity: number;
  category?: string;
  discount?: number;
}

export function calculateTax(input: {
  country: string;
  items: TaxLineInput[];
  pricesIncludeTax: boolean;
  orderDiscount?: number;
  shipping?: number;
  shippingTaxable?: boolean;
  withholding?: string;
}) {
  const table = TAX_TABLE[input.country];
  if (!table) throw notFound(`Tax rules for '${input.country}'`);
  const rate = effectiveRate(table.components);

  const gross = input.items.map((it) => Math.max(0, it.unitPrice * it.quantity - (it.discount ?? 0)));
  const linesTotal = gross.reduce((s, g) => s + g, 0);
  const orderDiscount = Math.min(input.orderDiscount ?? 0, linesTotal);

  const lines = input.items.map((it, i) => {
    // Order-level discount is apportioned across lines by value.
    const share = linesTotal > 0 ? (gross[i] / linesTotal) * orderDiscount : 0;
    const amount = gross[i] - share;
    const category = it.category ?? "standard";
    const treatment = table.exemptCategories.includes(category) ? "exempt" : table.zeroRatedCategories.includes(category) ? "zero_rated" : "standard";
    const lineRate = treatment === "standard" ? rate : 0;
    const net = input.pricesIncludeTax ? amount / (1 + lineRate) : amount;
    const taxes = treatment === "standard" ? breakdown(net, table.components) : [];
    const tax = taxes.reduce((s, t) => s + t.amount, 0);
    return {
      description: it.description ?? null,
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      category,
      treatment,
      discount: money((it.discount ?? 0) + share),
      net: money(net),
      tax: money(tax),
      gross: money(net + tax),
      taxes: taxes.map((t) => ({ ...t, amount: money(t.amount) })),
    };
  });

  let shippingNet = 0, shippingTax = 0;
  if (input.shipping) {
    const taxable = input.shippingTaxable ?? true;
    shippingNet = input.pricesIncludeTax && taxable ? input.shipping / (1 + rate) : input.shipping;
    shippingTax = taxable ? shippingNet * rate : 0;
  }

  const subtotal = lines.reduce((s, l) => s + l.net, 0) + shippingNet;
  const totalTax = lines.reduce((s, l) => s + l.tax, 0) + shippingTax;
  const total = subtotal + totalTax;

  const summary = new Map<string, { code: string; name: string; rate: number; amount: number }>();
  for (const l of lines) for (const t of l.taxes) {
    const row = summary.get(t.code) ?? { code: t.code, name: t.name, rate: t.rate, amount: 0 };
    row.amount += t.amount;
    summary.set(t.code, row);
  }
  if (shippingTax) for (const t of breakdown(shippingNet, table.components)) {
    const row = summary.get(t.code) ?? { code: t.code, name: t.name, rate: t.rate, amount: 0 };
    row.amount += t.amount;
    summary.set(t.code, row);
  }

  let withholding = null;
  if (input.withholding) {
    const wht = table.withholding?.[input.withholding];
    if (!wht) throw validationError(`Unknown withholding type '${input.withholding}' for ${table.name}. Options: ${Object.keys(table.withholding ?? {}).join(", ") || "none"}.`);
    // WHT is deducted from the net (pre-VAT) value by the payer.
    const amount = subtotal * (wht.rate / 100);
    withholding = { type: input.withholding, description: wht.description, rate: wht.rate, amount: money(amount), amountPayable: money(total - amount) };
  }

  return {
    country: table.country,
    currency: table.currency,
    pricesIncludeTax: input.pricesIncludeTax,
    effectiveRate: Math.round(rate * 1e6) / 1e4,
    lines,
    shipping: input.shipping ? { net: money(shippingNet), tax: money(shippingTax) } : null,
    subtotal: money(subtotal),
    taxTotal: money(totalTax),
    total: money(total),
    taxSummary: [...summary.values()].map((t) => ({ ...t, amount: money(t.amount) })),
    withholding,
    rulesReviewedAt: table.reviewedAt,
  };
}

export const taxService: ServiceModule = {
  key: "tax",
  routes: [
    {
      method: "GET",
      path: "/countries",
      summary: "List supported countries and their tax rates",
      async handler() {
        return Object.values(TAX_TABLE).map((t) => ({
          country: t.country,
          name: t.name,
          currency: t.currency,
          effectiveRate: Math.round(effectiveRate(t.components) * 1e6) / 1e4,
          components: t.components,
          withholdingTypes: Object.keys(t.withholding ?? {}),
        }));
      },
    },
    {
      method: "GET",
      path: "/countries/:country",
      summary: "Get one country's full tax rules",
      async handler(ctx) {
        const table = TAX_TABLE[ctx.params.country.toUpperCase()];
        if (!table) throw notFound(`Tax rules for '${ctx.params.country}'`);
        return { ...table, effectiveRate: Math.round(effectiveRate(table.components) * 1e6) / 1e4 };
      },
    },
    {
      method: "POST",
      path: "/calculate",
      summary: "Calculate tax for an order",
      description:
        "Per-line VAT with exempt / zero-rated categories, order discount apportionment, taxable shipping and optional withholding tax. Set pricesIncludeTax when your prices are VAT-inclusive.",
      body: {
        country: "NG",
        pricesIncludeTax: false,
        items: [
          { description: "Rice 50kg", unitPrice: 85000, quantity: 1, category: "basic_food" },
          { description: "Bluetooth speaker", unitPrice: 25000, quantity: 2 },
        ],
        orderDiscount: 5000,
        shipping: 3500,
        withholding: "contract_supply",
      },
      async handler(ctx) {
        const body = await ctx.json();
        const country = (str(body, "country", { max: 2 }) ?? "NG").toUpperCase();
        const items = arr<Record<string, unknown>>(body, "items", { required: true, min: 1, max: 500 }).map((it, i) => {
          if (!it || typeof it !== "object") throw validationError(`'items[${i}]' must be an object.`);
          return {
            description: str(it, "description", { max: 300 }),
            unitPrice: reqNum(it, "unitPrice", { min: 0 }),
            quantity: num(it, "quantity", { min: 0 }) ?? 1,
            category: str(it, "category", { max: 50 }),
            discount: num(it, "discount", { min: 0 }),
          };
        });
        return calculateTax({
          country,
          items,
          pricesIncludeTax: bool(body, "pricesIncludeTax", false),
          orderDiscount: num(body, "orderDiscount", { min: 0 }),
          shipping: num(body, "shipping", { min: 0 }),
          shippingTaxable: bool(body, "shippingTaxable", true),
          withholding: str(body, "withholding", { max: 50 }),
        });
      },
    },
    {
      method: "POST",
      path: "/reverse",
      summary: "Split a tax-inclusive amount into net and tax",
      body: { country: "NG", amount: 10750 },
      async handler(ctx) {
        const body = await ctx.json();
        const country = (str(body, "country", { max: 2 }) ?? "NG").toUpperCase();
        const amount = reqNum(body, "amount", { min: 0 });
        const result = calculateTax({ country, items: [{ unitPrice: amount, quantity: 1 }], pricesIncludeTax: true });
        return { country, currency: result.currency, gross: amount, net: result.subtotal, tax: result.taxTotal, taxSummary: result.taxSummary };
      },
    },
    {
      method: "POST",
      path: "/withholding",
      summary: "Calculate withholding tax on a payment",
      body: { country: "NG", type: "consultancy", amount: 500000 },
      async handler(ctx) {
        const body = await ctx.json();
        const country = (str(body, "country", { max: 2 }) ?? "NG").toUpperCase();
        const table = TAX_TABLE[country];
        if (!table?.withholding) throw notFound(`Withholding tax rules for '${country}'`);
        const type = oneOf(body, "type", Object.keys(table.withholding));
        const amount = reqNum(body, "amount", { min: 0 });
        const wht = table.withholding[type];
        const deducted = money((amount * wht.rate) / 100);
        return { country, type, description: wht.description, rate: wht.rate, grossAmount: amount, withholdingTax: deducted, netPayable: money(amount - deducted) };
      },
    },
  ],
};
