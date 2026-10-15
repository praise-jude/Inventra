// Self-test for the API Platform's pure logic (no database or network).
// Run: npx tsx --conditions react-server scripts/api-platform-selftest.mts
import assert from "node:assert/strict";
import { calculateTax } from "@/lib/api-platform/services/tax";
import { validateCode, barcodeService } from "@/lib/api-platform/services/barcode";
import { nameScore } from "@/lib/api-platform/services/identity";
import { denseSeries, forecastSeries, stockPlan, zForServiceLevel } from "@/lib/api-platform/forecast";
import { smsSegments } from "@/lib/api-platform/providers/termii";
import { paymentPlatformFee, API_PLANS } from "@/lib/api-platform/plans";
import { normalizePhone } from "@/lib/api-platform/validate";
import { SERVICE_MODULES } from "@/lib/api-platform/registry";
import { SERVICES } from "@/lib/api-platform/catalog";
import { platformOpenApi } from "@/lib/api-platform/openapi";
import { matchRoute } from "@/lib/api-platform/gateway";
import { smartAnswer } from "@/lib/api-platform/services/chatbot";

let passed = 0;
function test(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve().then(fn).then(
    () => {
      passed++;
      console.log("ok  -", name);
    },
    (err) => {
      console.error("FAIL-", name, "\n", err);
      process.exitCode = 1;
    },
  );
}

await test("NG VAT exclusive: 7.5% on taxable lines, basic food exempt", () => {
  const r = calculateTax({ country: "NG", pricesIncludeTax: false, items: [{ unitPrice: 85000, quantity: 1, category: "basic_food" }, { unitPrice: 25000, quantity: 2 }] });
  assert.equal(r.lines[0].tax, 0);
  assert.equal(r.lines[0].treatment, "exempt");
  assert.equal(r.lines[1].tax, 3750);
  assert.equal(r.subtotal, 135000);
  assert.equal(r.total, 138750);
});

await test("NG VAT inclusive: 10,750 gross = 10,000 net + 750 VAT", () => {
  const r = calculateTax({ country: "NG", pricesIncludeTax: true, items: [{ unitPrice: 10750, quantity: 1 }] });
  assert.equal(r.subtotal, 10000);
  assert.equal(r.taxTotal, 750);
});

await test("Ghana: 5% levies, then 15% VAT on value + levies = 20.75%", () => {
  const r = calculateTax({ country: "GH", pricesIncludeTax: false, items: [{ unitPrice: 1000, quantity: 1 }] });
  assert.equal(r.taxTotal, 207.5);
  assert.equal(r.effectiveRate, 20.75);
});

await test("order discount apportioned + WHT on net", () => {
  const r = calculateTax({ country: "NG", pricesIncludeTax: false, items: [{ unitPrice: 1000, quantity: 1 }, { unitPrice: 3000, quantity: 1 }], orderDiscount: 400, withholding: "contract_supply" });
  assert.equal(r.subtotal, 3600);
  assert.equal(r.taxTotal, 270);
  assert.equal(r.withholding!.amount, 180);
  assert.equal(r.withholding!.amountPayable, 3690);
});

await test("unknown country -> 404", () => {
  assert.throws(() => calculateTax({ country: "XX", pricesIncludeTax: false, items: [{ unitPrice: 1, quantity: 1 }] }), /not found/);
});

await test("EAN-13 check digit validation", () => {
  assert.equal(validateCode("5901234123457").valid, true);
  assert.equal(validateCode("5901234123458").valid, false);
  assert.equal(validateCode("036000291452").type, "upca");
  assert.equal(validateCode("036000291452").valid, true);
});

await test("barcode + QR generation via bwip-js (SVG and PNG)", async () => {
  const gen = barcodeService.routes.find((r) => r.path === "/generate")!;
  const mk = (body: Record<string, unknown>) => ({ json: async () => body } as never);
  const qr = (await gen.handler(mk({ type: "qrcode", text: "https://royalinventra.com.ng", format: "png" }))) as { mimeType: string; data: string };
  assert.equal(qr.mimeType, "image/png");
  assert.ok(Buffer.from(qr.data, "base64").subarray(1, 4).toString() === "PNG");
  const ean = (await gen.handler(mk({ type: "ean13", text: "590123412345", format: "svg" }))) as { data: string };
  assert.match(ean.data, /^<svg/);
  await assert.rejects(() => gen.handler(mk({ type: "ean13", text: "abc" })), /Can't encode/);
});

await test("name matching tolerates order and middle names", () => {
  assert.equal(nameScore("Adaeze Okafor", "OKAFOR ADAEZE CHIOMA"), 100);
  assert.equal(nameScore("Ada", "Adaeze"), 0);
  assert.equal(nameScore(null, "x"), null);
});

await test("SMS segment counting (GSM-7 vs unicode)", () => {
  assert.equal(smsSegments("a".repeat(160)), 1);
  assert.equal(smsSegments("a".repeat(161)), 2);
  assert.equal(smsSegments("₦".repeat(70)), 1);
  assert.equal(smsSegments("₦".repeat(71)), 2);
});

await test("Nigerian phone normalisation", () => {
  assert.equal(normalizePhone("0803 123 4567"), "2348031234567");
  assert.equal(normalizePhone("+2348031234567"), "2348031234567");
  assert.equal(normalizePhone("123"), null);
});

await test("payment fee 0.5% capped at ₦1,000", () => {
  assert.equal(paymentPlatformFee(10000), 50);
  assert.equal(paymentPlatformFee(1_000_000), 1000);
});

await test("forecast: steady demand ~5/day gives sensible plan", () => {
  const byDay = new Map<string, number>();
  const end = new Date();
  for (let i = 0; i < 90; i++) byDay.set(new Date(end.getTime() - i * 86_400_000).toISOString().slice(0, 10), 4 + (i % 3));
  const f = forecastSeries(denseSeries(byDay, 90, end), { horizonDays: 30, leadTimeDays: 7, serviceLevel: 0.95 });
  assert.ok(f.averageDaily > 4.5 && f.averageDaily < 5.5, `avg ${f.averageDaily}`);
  assert.ok(f.horizonDemand > 120 && f.horizonDemand < 180, `horizon ${f.horizonDemand}`);
  assert.equal(f.confidence, "high");
  const plan = stockPlan(f, 20, 30, 7);
  assert.equal(plan.urgency, "critical");
  assert.ok(plan.recommendedOrderQty > 150);
  assert.ok(plan.stockoutDate);
});

await test("forecast: no history -> zero demand, low confidence", () => {
  const f = forecastSeries(denseSeries(undefined, 30), { horizonDays: 14, leadTimeDays: 7, serviceLevel: 0.95 });
  assert.equal(f.horizonDemand, 0);
  assert.equal(f.confidence, "low");
});

await test("z-score interpolation", () => {
  assert.ok(Math.abs(zForServiceLevel(0.95) - 1.645) < 1e-9);
});

await test("registry: one module per catalog service, unique method+path", () => {
  assert.equal(SERVICE_MODULES.length, SERVICES.length);
  assert.equal(SERVICES.length, 18);
  for (const m of SERVICE_MODULES) {
    assert.ok(SERVICES.some((s) => s.key === m.key), m.key);
    const seen = new Set<string>();
    for (const r of m.routes) {
      const k = `${r.method} ${r.path}`;
      assert.ok(!seen.has(k), `duplicate ${m.key} ${k}`);
      seen.add(k);
    }
  }
});

await test("openapi spec covers every route", () => {
  const { paths } = platformOpenApi();
  const ops = Object.values(paths).reduce((s, p) => s + Object.keys(p).length, 0);
  const routes = SERVICE_MODULES.reduce((s, m) => s + m.routes.length, 0);
  assert.equal(ops, routes);
  console.log(`      ${routes} endpoints across ${SERVICE_MODULES.length} APIs`);
});

await test("plans ascend in price and quota", () => {
  for (let i = 1; i < API_PLANS.length; i++) {
    assert.ok(API_PLANS[i].priceMonthly > API_PLANS[i - 1].priceMonthly);
    assert.ok(API_PLANS[i].monthlyCalls > API_PLANS[i - 1].monthlyCalls);
  }
});

await test("gateway routing: params, wildcards, roots and 405s", () => {
  const a = matchRoute("loyalty", "POST", "/members/cust_1/earn");
  assert.equal(a.route?.path, "/members/:member/earn");
  assert.equal(a.params.member, "cust_1");
  const b = matchRoute("storage", "PUT", "/buckets/receipts/objects/2026/oct/r1.pdf");
  assert.equal(b.params.bucket, "receipts");
  assert.equal(b.params.key, "2026/oct/r1.pdf");
  assert.equal(matchRoute("documents", "POST", "/").route?.summary, "Create (upload) a document");
  assert.equal(matchRoute("documents", "POST", "/generate").route?.path, "/generate");
  assert.equal(matchRoute("documents", "GET", "/abc").params.id, "abc");
  const c = matchRoute("tax", "DELETE", "/calculate");
  assert.equal(c.route, null);
  assert.equal(c.pathMatched, true);
  assert.equal(matchRoute("tax", "GET", "/nope").pathMatched, false);
});

await test("free smart chatbot: greeting, FAQ, price/stock, handoff", () => {
  const settings = { bot_name: "Ada", business_name: "Ada's Fabrics", tone: "friendly", instructions: null, include_products: true, handoff_message: "Let me get a team member." };
  const faq = [
    { question: "Do you deliver outside Lagos?", answer: "Yes, nationwide in 2-5 working days." },
    { question: "What are your opening hours?", answer: "Mon-Sat, 9am to 6pm." },
  ];
  const fabric = { name: "Red Ankara", brand: null, sell_price: 18000, qty_on_hand: 14, qty_reserved: 0, unit: "each", sku: "A1" };
  assert.match(smartAnswer("Hello!", faq, settings, [], "Bola").reply, /^Hi Bola! I'm Ada from Ada's Fabrics/);
  assert.equal(smartAnswer("do you deliver outside lagos", faq, settings, []).reply, faq[0].answer);
  assert.equal(smartAnswer("what time do you open? hours", faq, settings, []).reply, faq[1].answer);
  const price = smartAnswer("how much is red ankara", faq, settings, [fabric]);
  assert.match(price.reply, /Red Ankara is ₦18,000 — 14 in stock/);
  const human = smartAnswer("I want a refund", faq, settings, [fabric]);
  assert.equal(human.needsHuman, true);
  assert.equal(smartAnswer("zzz qqq", faq, settings, []).needsHuman, true);
});

console.log(`\n${passed} passed`);
