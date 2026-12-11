import assert from "node:assert/strict";
import { notifyShopOrderPaid } from "../lib/shop-notify";

// A tiny stand-in for the database: each table returns the rows set below, and inserts are recorded.
const inserted: any[] = [];
const tables: Record<string, any> = {
  shop_orders: { id: "o1", org_id: "org1", reference: "SO-ABC", customer_name: "Ada", customer_phone: "+2348030000000", customer_email: "ada@example.com", delivery_address: "5 Wuse", items: [{ name: "Rice", quantity: 2, unitPrice: 5000 }], total: 10000 },
  storefronts: { display_name: "Mama Put", whatsapp_phone: "2348030000000", delivery_note: "24 hours" },
  organizations: { currency: "NGN" },
  profiles: [{ id: "u1", email: "owner@example.com" }],
};
const chain = (t: string): any => {
  const q: any = { select: () => q, eq: () => q, in: () => q, maybeSingle: async () => ({ data: tables[t] }), then: (r: any) => r({ data: tables[t] }) };
  if (t === "notifications") q.insert = async (row: any) => { inserted.push(row); return { error: null }; };
  return q;
};
const admin: any = { from: (t: string) => ({ ...chain(t), insert: async (row: any) => { inserted.push(row); return { error: null }; } }) };

await notifyShopOrderPaid(admin, "o1");
assert.equal(inserted.length, 1, "one bell notification for the one owner");
assert.equal(inserted[0].type, "shop_order_paid");
assert.match(inserted[0].title, /SO-ABC/);
tables.shop_orders = null;
await notifyShopOrderPaid(admin, "missing"); // must not throw

import { parseZones } from "../lib/shop-zones";
assert.deepEqual(parseZones([{ name: " Wuse ", fee: "1500" }, { name: "wuse", fee: 1 }, { name: "", fee: 5 }, { name: "Bad", fee: -1 }, { name: "Far", fee: 5e9 }, { name: "Free", fee: 0 }]), [{ name: "Wuse", fee: 1500 }, { name: "Free", fee: 0 }]);
assert.deepEqual(parseZones(null), []);
console.log("shop-notify selftest ok");
