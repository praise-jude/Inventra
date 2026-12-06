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
import { classifyVtpass, readRequeryResult, readVtpassResult, vtpassRequestId } from "@/lib/api-platform/providers/vtpass";
import { billFee, settleBill, simulateBill, BILL_SERVICES } from "@/lib/api-platform/services/bills";
import { WALLET_PRICES } from "@/lib/api-platform/plans";
import { openCredentials, sealCredentials } from "@/lib/api-platform/connections";
import { estimateRoute, sandboxPlace } from "@/lib/api-platform/services/maps";
import { imageUrl } from "@/lib/api-platform/services/media";
import { pickLabel } from "@/lib/api-platform/services/ai";
import { rebase } from "@/lib/api-platform/services/fx";
import { mapSmileResult, smileSignature, verifySmileSignature } from "@/lib/api-platform/providers/smile-id";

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
  assert.equal(SERVICES.length, 25);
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

await test("VTpass: only delivered is success, only known codes fail, anything else stays pending", () => {
  assert.equal(classifyVtpass("000", "delivered"), "success");
  assert.equal(classifyVtpass("000", "pending"), "pending");
  assert.equal(classifyVtpass("000", "initiated"), "pending");
  assert.equal(classifyVtpass("099", undefined), "pending");
  assert.equal(classifyVtpass("016", undefined), "failed");
  assert.equal(classifyVtpass("091", undefined), "failed");
  assert.equal(classifyVtpass("014", undefined), "pending");
  assert.equal(classifyVtpass("999", undefined), "pending");
  assert.equal(classifyVtpass(undefined, undefined), "pending");
  assert.equal(readVtpassResult(null).outcome, "pending");
});

await test("VTpass requery: never refunds on an error about the requery itself", () => {
  assert.equal(readRequeryResult({ code: "016" }, false).outcome, "failed");
  assert.equal(readRequeryResult({ code: "087" }, true).outcome, "pending");
  assert.equal(readRequeryResult({ code: "027" }, true).outcome, "pending");
  assert.equal(readRequeryResult({ code: "015" }, false).outcome, "pending");
  assert.equal(readRequeryResult({ code: "015" }, true).outcome, "failed");
  assert.equal(readRequeryResult({ code: "000", content: { transactions: { status: "delivered" } } }, false).outcome, "success");
});

await test("VTpass: electricity token and Lagos-time request id", () => {
  const r = readVtpassResult({ code: "000", content: { transactions: { status: "delivered", transactionId: 171 } }, purchased_code: "Token : 26362054405982757802", token: "Token : 26362054405982757802", units: "79.9 kWh" });
  assert.equal(r.token, "26362054405982757802");
  assert.equal(r.units, "79.9 kWh");
  assert.equal(r.transactionId, "171");
  assert.equal(vtpassRequestId("abc", new Date("2026-11-01T23:30:00Z")), "202611020030abc");
});

await test("bills: fees and sandbox scenarios", () => {
  assert.equal(billFee("electricity"), 100);
  assert.equal(billFee("airtime"), 0);
  assert.equal(simulateBill("08031234560", "airtime").outcome, "failed");
  assert.equal(simulateBill("08031234569", "airtime").outcome, "pending");
  assert.equal(simulateBill("1111111111111", "electricity").units, "42.5 kWh");
  assert.equal(new Set(BILL_SERVICES.map((s) => s.id)).size, BILL_SERVICES.length);
});

await test("connections: credentials round-trip, and tampering is rejected", () => {
  process.env.API_CONNECTIONS_KEY = "selftest-key";
  const sealed = sealCredentials({ apiKey: "AIza-secret" });
  assert.ok(!sealed.includes("AIza-secret"));
  assert.equal(openCredentials(sealed).apiKey, "AIza-secret");
  const parts = sealed.split(".");
  parts[3] = Buffer.from("tampered").toString("base64");
  assert.throws(() => openCredentials(parts.join(".")));
  process.env.API_CONNECTIONS_KEY = "another-key";
  assert.throws(() => openCredentials(sealed));
});

await test("maps sandbox: Lagos to Abuja is a sensible distance", () => {
  const route = estimateRoute(sandboxPlace("Lagos")!, sandboxPlace("Abuja")!);
  assert.ok(route.distanceKm > 600 && route.distanceKm < 800);
  assert.equal(sandboxPlace("Timbuktu"), null);
  assert.equal(sandboxPlace("12 Allen Avenue, Ikeja")!.name, "Ikeja, Lagos");
});

await test("media URLs, AI labels and currency rebasing", () => {
  assert.equal(imageUrl("shop", "a/b", { width: 200, height: 200, crop: "fill" }), "https://res.cloudinary.com/shop/image/upload/c_fill,w_200,h_200,f_auto,q_auto/a/b");
  assert.equal(pickLabel(' "Billing". ', ["billing", "delivery"]), "billing");
  assert.equal(pickLabel("none", ["billing", "delivery"]), null);
  const ngn = rebase({ USD: 1, NGN: 1500 }, "NGN");
  assert.equal(ngn.NGN, 1);
  assert.equal(ngn.USD, Number((1 / 1500).toPrecision(8)));
  assert.throws(() => rebase({ USD: 1 }, "EUR"), /not found/);
});

await test("Smile ID: webhook signature and result mapping", () => {
  process.env.SMILE_ID_PARTNER_ID = "1234";
  process.env.SMILE_ID_API_KEY = "live-key";
  const ts = "2026-11-01T10:00:00.000Z";
  const good = smileSignature("live-key", "1234", ts);
  assert.equal(verifySmileSignature(good, ts), true);
  assert.equal(verifySmileSignature(good, "2026-11-01T10:00:01.000Z"), false);
  assert.equal(verifySmileSignature(smileSignature("wrong", "1234", ts), ts), false);
  assert.equal(verifySmileSignature(null, ts), false);
  assert.equal(mapSmileResult("clear", undefined), "verified");
  assert.equal(mapSmileResult("attention", "medium_risk"), "mismatch");
  assert.equal(mapSmileResult("block", "identifier_not_found"), "not_found");
  assert.equal(mapSmileResult("block", "high_risk"), "mismatch");
  assert.equal(mapSmileResult("error", "service_unavailable"), "error");
});

// A stand-in for the database: every chained call returns itself, and
// awaiting or finishing the chain gives an empty success.
function fakeAdmin(single: unknown = null) {
  const chain: any = new Proxy(function () {}, {
    get(_t, prop) {
      if (prop === "then") return (resolve: (v: unknown) => void) => resolve({ data: single, error: null, count: 0 });
      if (prop === "maybeSingle" || prop === "single") return async () => ({ data: single, error: null });
      return () => chain;
    },
  });
  return chain;
}

function sandboxCall(service: string, method: string, path: string, body: Record<string, unknown>, query = "") {
  const { route, params } = matchRoute(service as never, method, path);
  assert.ok(route, `${method} ${service}${path} exists`);
  const ctx: any = {
    sandbox: true,
    environment: "test",
    orgId: "org",
    admin: fakeAdmin({ id: "row", created_at: "2026-11-01T00:00:00Z" }),
    params,
    query: new URLSearchParams(query),
    json: async () => body,
    charge: async () => 0,
    refund: async () => undefined,
  };
  return route!.handler(ctx) as Promise<any>;
}

await test("a failed bill is refunded once, even if two checks settle it", async () => {
  const row: any = { id: "b1", org_id: "o", reference: "r1", status: "pending", charged_amount: 2100, provider_transaction_id: null, token: null, units: null };
  let open = true;
  const refunds: unknown[] = [];
  const admin: any = {
    from: () => {
      const chain: any = {
        update: () => chain,
        eq: () => chain,
        in: () => chain,
        select: () => chain,
        maybeSingle: async () => {
          if (!open) return { data: null };
          open = false;
          return { data: { ...row, status: "failed" } };
        },
      };
      return chain;
    },
    rpc: async (_name: string, args: unknown) => {
      refunds.push(args);
      return { error: null };
    },
  };
  await settleBill(admin, row, { outcome: "failed" });
  await settleBill(admin, row, { outcome: "failed" });
  assert.equal(refunds.length, 1);
  assert.equal((refunds[0] as any).p_amount, 2100);
  assert.equal((refunds[0] as any).p_reference, "bill_refund:b1");
});

await test("a successful or sandbox bill never refunds", async () => {
  let rpcCalls = 0;
  const admin: any = { from: () => fakeAdmin({ status: "success" }), rpc: async () => (rpcCalls++, { error: null }) };
  await settleBill(admin, { id: "b2", charged_amount: 500 } as any, { outcome: "success" });
  await settleBill(admin, { id: "b3", charged_amount: 0 } as any, { outcome: "failed" });
  assert.equal(rpcCalls, 0);
});

await test("sandbox: bills catalogue, plans and verify", async () => {
  const services = await sandboxCall("bills", "GET", "/services", {}, "category=electricity");
  assert.equal(services.items.length, 10);
  assert.equal(services.items[0].fee, WALLET_PRICES.bill_service_fee);
  assert.ok((await sandboxCall("bills", "GET", "/services/mtn-data/plans", {})).items.length > 0);
  assert.equal((await sandboxCall("bills", "POST", "/verify", { service: "ikeja-electric", customerId: "1111111111111", meterType: "prepaid" })).customerName, "ADAEZE OKAFOR");
  assert.equal((await sandboxCall("bills", "POST", "/verify", { service: "ikeja-electric", customerId: "1111111111110", meterType: "prepaid" })).valid, false);
  await assert.rejects(sandboxCall("bills", "POST", "/verify", { service: "mtn", customerId: "08031234567" }), /Only electricity/);
});

await test("sandbox: WhatsApp, push, maps, media, AI and FX run with no accounts", async () => {
  assert.equal((await sandboxCall("whatsapp", "POST", "/messages", { to: "08031234567", text: "Hi" })).status, "simulated");
  await assert.rejects(sandboxCall("whatsapp", "POST", "/messages", { to: "nope", text: "Hi" }), /phone number/);
  assert.equal((await sandboxCall("whatsapp", "PUT", "/connection", { phoneNumberId: "1065", accessToken: "x".repeat(30) })).connected, true);
  await assert.rejects(sandboxCall("whatsapp", "PUT", "/connection", { phoneNumberId: "0803-bad", accessToken: "x".repeat(30) }), /numeric ID/);
  assert.deepEqual((await sandboxCall("push", "POST", "/send", { tokens: ["good", "bad1"], title: "T", body: "B" })).invalidTokens, ["bad1"]);
  assert.ok((await sandboxCall("maps", "POST", "/distance", { origin: "Ikeja", destination: "Abuja" })).distanceKm > 500);
  assert.equal((await sandboxCall("maps", "POST", "/geocode", { address: "Timbuktu" })).found, false);
  assert.equal((await sandboxCall("media", "POST", "/images", { file: "https://example.com/a.jpg", folder: "p", publicId: "a" })).publicId, "p/a");
  await assert.rejects(sandboxCall("media", "POST", "/images", { file: "file:///etc/passwd" }), /https/);
  assert.match((await sandboxCall("ai", "POST", "/product-description", { name: "Ankara" })).text, /Ankara/);
  assert.equal((await sandboxCall("ai", "POST", "/classify", { text: "x", labels: ["a", "b"] })).label, "a");
  assert.equal((await sandboxCall("fx", "GET", "/convert", {}, "from=USD&to=NGN&amount=10")).result, 15000);
  assert.equal(Object.keys((await sandboxCall("fx", "GET", "/rates", {}, "base=NGN&symbols=USD,GBP")).rates).length, 2);
});

await test("sandbox: face, document and international checks need consent", async () => {
  const image = "a".repeat(200);
  await assert.rejects(sandboxCall("identity", "POST", "/face-match", { selfie: image, idPhoto: image }), /consent/);
  assert.equal((await sandboxCall("identity", "POST", "/face-match", { selfie: image, idPhoto: image, consent: true })).status, "verified");
  assert.equal((await sandboxCall("identity", "POST", "/face-match", { selfie: image, idPhoto: image, threshold: 99, consent: true })).status, "mismatch");
  assert.equal((await sandboxCall("identity", "POST", "/document", { image, country: "ng", type: "passport", consent: true })).status, "verified");
  const intl = { country: "GH", idType: "passport", firstName: "K", lastName: "M", email: "k@example.com", consent: true };
  assert.equal((await sandboxCall("identity", "POST", "/international", { ...intl, idNumber: "G123" })).status, "verified");
  assert.equal((await sandboxCall("identity", "POST", "/international", { ...intl, idNumber: "G120" })).status, "not_found");
});

await test("every new API is routed, documented and priced", () => {
  const paths = platformOpenApi().paths;
  for (const p of ["/bills/purchase", "/whatsapp/messages", "/push/send", "/maps/distance", "/media/images", "/ai/classify", "/fx/convert", "/identity/face-match"]) assert.ok(paths[p], p);
  assert.equal(SERVICES.length, 25);
  assert.equal(SERVICE_MODULES.length, 25);
});

console.log(`\n${passed} passed`);
