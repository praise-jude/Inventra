import assert from "node:assert/strict";
const { suggestQuantity, buildOrderMessage, whatsappLink } = await import("../lib/reorder-message.ts");

// Sold 60 in 30 days (2/day): 2 weeks = 28, + reorder level 10 = 38 target; has 5 -> order 33.
assert.equal(suggestQuantity({ qtyOnHand: 5, reorderLevel: 10, soldLast30: 60, onOrder: 0 }), 33);
// No sales: top up to twice the reorder level.
assert.equal(suggestQuantity({ qtyOnHand: 2, reorderLevel: 10, soldLast30: 0, onOrder: 0 }), 18);
// Already on order counts; never below 1; negative stock treated as 0.
assert.equal(suggestQuantity({ qtyOnHand: 2, reorderLevel: 10, soldLast30: 0, onOrder: 50 }), 1);
assert.equal(suggestQuantity({ qtyOnHand: -3, reorderLevel: 5, soldLast30: 0, onOrder: 0 }), 10);

const msg = buildOrderMessage({ supplierContact: "Mr Bayo", businessName: "Mama Ngozi Stores", reference: "SR-AB12CD34", deliverTo: "Main shop, 12 Allen Ave", items: [{ name: "Peak Milk 400g", unit: "carton", quantity: 3 }, { name: "Indomie", unit: "each", quantity: 40 }], note: "before Friday" });
assert.ok(msg.startsWith("Hello Mr Bayo, this is Mama Ngozi Stores."));
assert.ok(msg.includes("• 3 cartons x Peak Milk 400g") && msg.includes("• 40 x Indomie"));
assert.ok(msg.includes("SR-AB12CD34") && msg.includes("Deliver to: Main shop, 12 Allen Ave") && msg.includes("Note: before Friday"));
assert.ok(whatsappLink("08031234567", msg)!.startsWith("https://wa.me/2348031234567?text=Hello%20Mr%20Bayo"));
console.log("reorder selftest: 8 checks passed");
