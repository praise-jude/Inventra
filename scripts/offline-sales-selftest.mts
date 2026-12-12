import assert from "node:assert/strict";
const { performRecordSale } = await import("../lib/actions/sales.ts");

// A pretend database: just enough of supabase-js for performRecordSale.
// Tracks rows per table, enforces unique sale ids (like the real primary key)
// and can "drop the network" after the sale row is written.
function fakeDb(opts: { failAfterSale?: boolean } = {}) {
  const tables: Record<string, Record<string, unknown>[]> = { sales: [], sale_payments: [], stock_movements: [] };
  let failNext = opts.failAfterSale ?? false;
  function from(table: string) {
    tables[table] ??= [];
    const filters: [string, unknown][] = [];
    let head = false;
    const q: any = {
      select(_cols?: string, o?: { head?: boolean }) { head = !!o?.head; return q; },
      eq(col: string, val: unknown) { filters.push([col, val]); return q; },
      in() { return q; },
      rows() { return tables[table].filter((r) => filters.every(([c, v]) => r[c] === v)); },
      maybeSingle() { return Promise.resolve({ data: q.rows()[0] ?? null, error: null }); },
      single() { return Promise.resolve({ data: q.rows()[0] ?? null, error: null }); },
      then(res: (v: unknown) => void) { const r = q.rows(); res(head ? { count: r.length, error: null } : { data: r, error: null }); },
      insert(row: Record<string, unknown> | Record<string, unknown>[]) {
        const rows = Array.isArray(row) ? row : [row];
        if (table !== "sales" && failNext) {
          failNext = false;
          const err = { data: null, error: { message: "network dropped", code: "08006" } };
          return { select: () => ({ single: () => Promise.resolve(err) }), then: (res: (v: unknown) => void) => res(err) };
        }
        let error: unknown = null;
        for (const r of rows) {
          const withId = { id: r.id ?? crypto.randomUUID(), ...r };
          if (table === "sales" && tables.sales.some((s) => s.id === withId.id)) error = { code: "23505", message: "duplicate key" };
          else tables[table].push(withId);
        }
        const last = tables[table][tables[table].length - 1];
        const out = { data: error ? null : last, error };
        return { select: () => ({ single: () => Promise.resolve(out) }), then: (res: (v: unknown) => void) => res({ error }) };
      },
    };
    return q;
  }
  return { tables, client: { from } as any };
}

const ctx = { orgId: "org-1", userId: "user-1", role: "owner", actorName: "Ada Obi" };
const computed = { subtotal: 1000, discountAmount: 0, taxAmount: 0, total: 1000, maxDiscountPct: 0, lines: [{ productId: "p1", qty: 2, warehouseId: null, unitPrice: 500 }] };
const id = "3f2a1c4e-8b7d-4e6f-9a1b-2c3d4e5f6a7b";
const soldAt = new Date(Date.now() - 3 * 3600_000).toISOString();
const input = { items: [{ productId: "p1", qty: 2, discountPct: 0 }], paymentMethod: "cash", clientId: id, soldAt, offline: true };
let checks = 0;
const ok = (cond: boolean, msg: string) => { assert.ok(cond, msg); checks++; };
const swallow = async (p: Promise<unknown>) => { try { return await p; } catch (e) { if (!/static generation|revalidate|Invariant|workStore|outside a request/i.test(String(e))) throw e; } };

// 1. Sending the same offline sale twice saves it once.
{
  const db = fakeDb();
  await swallow(performRecordSale(db.client, ctx, input, computed));
  await swallow(performRecordSale(db.client, ctx, input, computed));
  ok(db.tables.sales.length === 1, "one sale row after two sends");
  ok(db.tables.sale_payments.length === 1, "one payment after two sends");
  ok(db.tables.stock_movements.length === 1, "stock taken once after two sends");
  ok(db.tables.sales[0].id === id, "sale keeps the id the device gave it");
  ok(db.tables.sales[0].created_at === soldAt, "sale keeps the time it was really made");
}

// 2. Network drops after the sale row: the resend finishes the missing parts.
{
  const db = fakeDb({ failAfterSale: true });
  await assert.rejects(Promise.resolve(performRecordSale(db.client, ctx, input, computed)).then(() => { throw new Error("should fail"); }, (e) => { throw e; }));
  ok(db.tables.sales.length === 1, "sale row written before the drop");
  await swallow(performRecordSale(db.client, ctx, input, computed));
  ok(db.tables.sales.length === 1, "still one sale after resend");
  ok(db.tables.sale_payments.length === 1 && db.tables.stock_movements.length === 1, "resend adds the missing payment and stock");
}

// 3. Bad device values are ignored, not trusted.
{
  const db = fakeDb();
  const future = new Date(Date.now() + 86_400_000).toISOString();
  await swallow(performRecordSale(db.client, ctx, { ...input, clientId: "not-a-uuid", soldAt: future }, computed));
  ok(db.tables.sales[0].id !== "not-a-uuid", "invalid id replaced by the database's own");
  ok(db.tables.sales[0].created_at === undefined, "future time ignored (database uses now)");
}

// 4. Normal online sale without an id still works as before.
{
  const db = fakeDb();
  await swallow(performRecordSale(db.client, ctx, { items: input.items, paymentMethod: "card" }, computed));
  ok(db.tables.sales.length === 1 && db.tables.sale_payments[0].method === "card", "online sale unchanged");
}

console.log(`offline-sales selftest: ${checks} checks passed`);
