import assert from "node:assert/strict";
const { reminderMessage, whatsappLink, payLink } = await import("../lib/debt-reminders.ts");

const msg = reminderMessage("Mama Ngozi Stores", "NGN", { customer_name: "Chidi Okafor", amount_owed: 12500, pay_token: "a".repeat(36) });
assert.ok(msg.startsWith("Hello Chidi,"));
assert.ok(msg.includes("Mama Ngozi Stores") && msg.includes("12,500"));
assert.ok(msg.includes(payLink("a".repeat(36))));
assert.equal(whatsappLink("0803 123 4567", "hi"), "https://wa.me/2348031234567?text=hi");
assert.equal(whatsappLink("+234 803 123 4567", "a b"), "https://wa.me/2348031234567?text=a%20b");
assert.equal(whatsappLink("123", "x"), null);
console.log("debt-reminders selftest: 6 checks passed");
