import "server-only";
import crypto from "node:crypto";
import { conflict, notFound, validationError, type ApiContext, type ServiceModule } from "@/lib/api-platform/types";
import { email, isUuid, oneOf, pagination, phone, round2, str, stringArray } from "@/lib/api-platform/validate";
import { sandboxNote } from "@/lib/api-platform/services/shared";

const CONTACT_COLUMNS = "id, name, phone, email, company, tags, notes, created_at";

function mapContact(c: Record<string, any>) {
  return { id: c.id, name: c.name, phone: c.phone, email: c.email, company: c.company, tags: c.tags ?? [], notes: c.notes, createdAt: c.created_at };
}

async function findContact(ctx: ApiContext, id: string) {
  if (!isUuid(id)) throw notFound(`Contact '${id}'`);
  const { data } = await ctx.admin.from("customers").select(CONTACT_COLUMNS).eq("org_id", ctx.orgId).eq("id", id).maybeSingle();
  if (!data) throw notFound(`Contact '${id}'`);
  return data as Record<string, any>;
}

async function purchaseStats(ctx: ApiContext, customerIds: string[]) {
  const stats = new Map<string, { orders: number; totalSpent: number; firstPurchaseAt: string | null; lastPurchaseAt: string | null }>();
  for (let i = 0; i < customerIds.length; i += 200) {
    const { data, error } = await ctx.admin
      .from("sales")
      .select("customer_id, total, created_at")
      .eq("org_id", ctx.orgId)
      .in("customer_id", customerIds.slice(i, i + 200))
      .limit(10000);
    if (error) throw error;
    for (const s of data ?? []) {
      const row = stats.get(s.customer_id) ?? { orders: 0, totalSpent: 0, firstPurchaseAt: null, lastPurchaseAt: null };
      row.orders++;
      row.totalSpent += Number(s.total);
      if (!row.firstPurchaseAt || s.created_at < row.firstPurchaseAt) row.firstPurchaseAt = s.created_at;
      if (!row.lastPurchaseAt || s.created_at > row.lastPurchaseAt) row.lastPurchaseAt = s.created_at;
      stats.set(s.customer_id, row);
    }
  }
  return stats;
}

function withStats(c: ReturnType<typeof mapContact>, s?: { orders: number; totalSpent: number; firstPurchaseAt: string | null; lastPurchaseAt: string | null }) {
  const daysSinceLast = s?.lastPurchaseAt ? Math.floor((Date.now() - new Date(s.lastPurchaseAt).getTime()) / 86_400_000) : null;
  return {
    ...c,
    stats: {
      orders: s?.orders ?? 0,
      totalSpent: round2(s?.totalSpent ?? 0),
      averageOrderValue: s?.orders ? round2(s.totalSpent / s.orders) : 0,
      firstPurchaseAt: s?.firstPurchaseAt ?? null,
      lastPurchaseAt: s?.lastPurchaseAt ?? null,
      daysSinceLastPurchase: daysSinceLast,
      lifecycle: !s?.orders ? "lead" : daysSinceLast !== null && daysSinceLast > 90 ? "lapsed" : daysSinceLast !== null && daysSinceLast > 45 ? "at_risk" : s.orders >= 5 ? "loyal" : "active",
    },
  };
}

function readContactFields(body: Record<string, unknown>, partial: boolean) {
  const fields: Record<string, unknown> = {};
  const name = str(body, "name", { required: !partial, max: 200 });
  if (name !== undefined) fields.name = name;
  if (body.email !== undefined) fields.email = email(body, "email") ?? null;
  if (body.phone !== undefined) fields.phone = phone(body, "phone") ?? null;
  if (body.company !== undefined) fields.company = str(body, "company", { max: 200 }) ?? null;
  if (body.notes !== undefined) fields.notes = str(body, "notes", { max: 5000 }) ?? null;
  if (body.tags !== undefined) fields.tags = stringArray(body, "tags", 30).map((t) => t.toLowerCase().slice(0, 40));
  return fields;
}

export const crmService: ServiceModule = {
  key: "crm",
  routes: [
    {
      method: "GET",
      path: "/contacts",
      summary: "List contacts",
      query: { search: "Name, email, phone or company", tag: "Filter by tag", withStats: "true to include purchase stats", limit: "1–100", offset: "0+" },
      async handler(ctx) {
        const { limit, offset } = pagination(ctx.query);
        let q = ctx.admin
          .from("customers")
          .select(CONTACT_COLUMNS, { count: "exact" })
          .eq("org_id", ctx.orgId)
          .order("created_at", { ascending: false })
          .range(offset, offset + limit - 1);
        const search = ctx.query.get("search")?.trim().replace(/[%_,()\\]/g, " ");
        if (search) q = q.or(`name.ilike.%${search}%,email.ilike.%${search}%,phone.ilike.%${search}%,company.ilike.%${search}%`);
        const tag = ctx.query.get("tag");
        if (tag) q = q.contains("tags", [tag.toLowerCase()]);
        const { data, error, count } = await q;
        if (error) throw error;
        const contacts = (data ?? []).map(mapContact);
        const items = ctx.query.get("withStats") === "true" ? await (async () => {
          const stats = await purchaseStats(ctx, contacts.map((c) => c.id));
          return contacts.map((c) => withStats(c, stats.get(c.id)));
        })() : contacts;
        return { items, pagination: { limit, offset, total: count ?? 0 } };
      },
    },
    {
      method: "POST",
      path: "/contacts",
      summary: "Create a contact",
      body: { name: "Chinedu Eze", phone: "08091234567", email: "chinedu@example.com", company: "Eze Stores", tags: ["wholesale", "lagos"] },
      async handler(ctx) {
        const fields = readContactFields(await ctx.json(), false);
        if (fields.email) {
          const { data: dupe } = await ctx.admin.from("customers").select("id").eq("org_id", ctx.orgId).ilike("email", String(fields.email)).limit(1).maybeSingle();
          if (dupe) throw conflict(`A contact with this email already exists (${dupe.id}).`);
        }
        if (ctx.sandbox) return { id: crypto.randomUUID(), ...fields, createdAt: new Date().toISOString(), ...sandboxNote(ctx, "the contact") };
        const { data, error } = await ctx.admin.from("customers").insert({ org_id: ctx.orgId, ...fields }).select(CONTACT_COLUMNS).single();
        if (error) throw error;
        return mapContact(data);
      },
    },
    {
      method: "GET",
      path: "/contacts/:id",
      summary: "Get a contact with purchase stats and recent orders",
      async handler(ctx) {
        const contact = mapContact(await findContact(ctx, ctx.params.id));
        const [stats, recent] = await Promise.all([
          purchaseStats(ctx, [contact.id]),
          ctx.admin.from("sales").select("id, total, created_at").eq("org_id", ctx.orgId).eq("customer_id", contact.id).order("created_at", { ascending: false }).limit(10),
        ]);
        return { ...withStats(contact, stats.get(contact.id)), recentOrders: (recent.data ?? []).map((s) => ({ id: s.id, total: Number(s.total), createdAt: s.created_at })) };
      },
    },
    {
      method: "PATCH",
      path: "/contacts/:id",
      summary: "Update a contact",
      body: { tags: ["wholesale", "vip"], notes: "Prefers delivery on Saturdays" },
      async handler(ctx) {
        const existing = await findContact(ctx, ctx.params.id);
        const fields = readContactFields(await ctx.json(), true);
        if (Object.keys(fields).length === 0) throw validationError("Send at least one field to update.");
        if (ctx.sandbox) return { ...mapContact({ ...existing, ...fields }), ...sandboxNote(ctx, "the update") };
        const { data, error } = await ctx.admin.from("customers").update(fields).eq("org_id", ctx.orgId).eq("id", existing.id).select(CONTACT_COLUMNS).single();
        if (error) throw error;
        return mapContact(data);
      },
    },
    {
      method: "POST",
      path: "/contacts/:id/activities",
      summary: "Create an activity (note, call, email, meeting or task)",
      body: { type: "call", subject: "Follow-up on bulk order", body: "Wants 20 cartons by Friday", dueAt: "2026-10-20T10:00:00Z" },
      async handler(ctx) {
        const contact = await findContact(ctx, ctx.params.id);
        const body = await ctx.json();
        const dueAt = str(body, "dueAt", { max: 40 });
        if (dueAt && Number.isNaN(new Date(dueAt).getTime())) throw validationError("'dueAt' must be an ISO date-time.");
        const row = {
          org_id: ctx.orgId,
          customer_id: contact.id,
          type: oneOf(body, "type", ["note", "call", "email", "meeting", "task"] as const),
          subject: str(body, "subject", { max: 300 }) ?? null,
          body: str(body, "body", { max: 10000 }) ?? null,
          due_at: dueAt ? new Date(dueAt).toISOString() : null,
        };
        if (ctx.sandbox) return { id: crypto.randomUUID(), ...row, ...sandboxNote(ctx, "the activity") };
        const { data, error } = await ctx.admin.from("crm_activities").insert(row).select("id, type, subject, body, due_at, completed_at, created_at").single();
        if (error) throw error;
        return { id: data.id, type: data.type, subject: data.subject, body: data.body, dueAt: data.due_at, completedAt: data.completed_at, createdAt: data.created_at };
      },
    },
    {
      method: "GET",
      path: "/contacts/:id/activities",
      summary: "List a contact's activities",
      async handler(ctx) {
        const contact = await findContact(ctx, ctx.params.id);
        const { data, error } = await ctx.admin
          .from("crm_activities")
          .select("id, type, subject, body, due_at, completed_at, created_at")
          .eq("customer_id", contact.id)
          .order("created_at", { ascending: false })
          .limit(200);
        if (error) throw error;
        return (data ?? []).map((a) => ({ id: a.id, type: a.type, subject: a.subject, body: a.body, dueAt: a.due_at, completedAt: a.completed_at, createdAt: a.created_at }));
      },
    },
    {
      method: "GET",
      path: "/insights",
      summary: "Top customers and customers at risk of churning",
      async handler(ctx) {
        const since = new Date(Date.now() - 365 * 86_400_000).toISOString();
        const { data, error } = await ctx.admin.from("sales").select("customer_id, total, created_at").eq("org_id", ctx.orgId).not("customer_id", "is", null).gte("created_at", since).limit(50000);
        if (error) throw error;
        const agg = new Map<string, { orders: number; total: number; last: string }>();
        for (const s of data ?? []) {
          const r = agg.get(s.customer_id) ?? { orders: 0, total: 0, last: s.created_at };
          r.orders++;
          r.total += Number(s.total);
          if (s.created_at > r.last) r.last = s.created_at;
          agg.set(s.customer_id, r);
        }
        const ids = [...agg.keys()];
        const names = new Map<string, Record<string, any>>();
        for (let i = 0; i < ids.length; i += 200) {
          const { data: rows } = await ctx.admin.from("customers").select(CONTACT_COLUMNS).in("id", ids.slice(i, i + 200));
          for (const r of rows ?? []) names.set(r.id, r);
        }
        const rows = ids
          .filter((id) => names.has(id))
          .map((id) => {
            const a = agg.get(id)!;
            return { ...mapContact(names.get(id)!), orders: a.orders, totalSpent: round2(a.total), lastPurchaseAt: a.last, daysSinceLastPurchase: Math.floor((Date.now() - new Date(a.last).getTime()) / 86_400_000) };
          });
        return {
          customersWithPurchases: rows.length,
          topCustomers: [...rows].sort((a, b) => b.totalSpent - a.totalSpent).slice(0, 20),
          atRisk: rows.filter((r) => r.orders >= 2 && r.daysSinceLastPurchase > 45).sort((a, b) => b.totalSpent - a.totalSpent).slice(0, 20),
        };
      },
    },
  ],
};
