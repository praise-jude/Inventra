import assert from "node:assert/strict";
const { lagosDayBounds, reportLines } = await import("../lib/owner-reports.ts");

// 23:30 UTC on 6 Dec is 00:30 on 7 Dec in Lagos.
const b = lagosDayBounds(new Date("2026-12-06T23:30:00Z"));
assert.equal(b.date, "2026-12-07");
assert.equal(b.start, "2026-12-06T23:00:00.000Z");
assert.equal(b.end, "2026-12-07T23:00:00.000Z");
const c = lagosDayBounds(new Date("2026-12-06T19:30:00Z"));
assert.equal(c.date, "2026-12-06");

const { lines, short } = reportLines(
  { date: "2026-12-06", salesCount: 12, revenue: 45000, profit: 9000, discounts: 500, byMethod: { cash: 20000, bank_transfer: 25000 }, expenses: 3000, voids: 1, bigDiscounts: 0, lowStock: [{ name: "Peak Milk", qty: 2 }], topSellers: [{ name: "Indomie", qty: 30 }] },
  "NGN",
);
assert.ok(lines.some((l) => l.includes("Sales: 12")));
assert.ok(lines.some((l) => l.startsWith("Cash expected") && l.includes("20,000")));
assert.ok(lines.some((l) => l.includes("Deleted sales: 1")));
assert.ok(short.includes("Peak Milk") && short.includes("1 deleted"));
console.log("owner-reports selftest: 6 checks passed");
