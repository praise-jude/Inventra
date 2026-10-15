import "server-only";
import { ApiError, conflict, notFound, validationError, type ApiContext, type ServiceModule } from "@/lib/api-platform/types";
import { arr, email, isUuid, num, obj, pagination, phone, reqNum, str } from "@/lib/api-platform/validate";

interface Settings {
  points_per_unit: number;
  spend_unit: number;
  point_value: number;
  min_redeem_points: number;
  tiers: { name: string; minPoints: number; multiplier?: number }[];
}

const DEFAULT_SETTINGS: Settings = {
  points_per_unit: 1,
  spend_unit: 100,
  point_value: 1,
  min_redeem_points: 100,
  tiers: [
    { name: "Bronze", minPoints: 0, multiplier: 1 },
    { name: "Silver", minPoints: 2000, multiplier: 1.25 },
    { name: "Gold", minPoints: 10000, multiplier: 1.5 },
    { name: "Platinum", minPoints: 50000, multiplier: 2 },
  ],
};

async function getSettings(ctx: ApiContext): Promise<Settings> {
  const { data } = await ctx.admin
    .from("loyalty_settings")
    .select("points_per_unit, spend_unit, point_value, min_redeem_points, tiers")
    .eq("org_id", ctx.orgId)
    .eq("environment", ctx.environment)
    .maybeSingle<Settings>();
  return data ? { ...data, points_per_unit: Number(data.points_per_unit), spend_unit: Number(data.spend_unit), point_value: Number(data.point_value) } : DEFAULT_SETTINGS;
}

function mapSettings(s: Settings) {
  return {
    pointsPerUnit: s.points_per_unit,
    spendUnit: s.spend_unit,
    pointValue: s.point_value,
    minRedeemPoints: s.min_redeem_points,
    tiers: s.tiers,
    summary: `Customers earn ${s.points_per_unit} point(s) per ₦${s.spend_unit} spent; each point is worth ₦${s.point_value} at redemption.`,
  };
}

const MEMBER_COLUMNS = "id, external_id, name, email, phone, points_balance, lifetime_points, tier, metadata, created_at, updated_at";

function mapMember(m: Record<string, any>, settings?: Settings) {
  return {
    id: m.id,
    externalId: m.external_id,
    name: m.name,
    email: m.email,
    phone: m.phone,
    pointsBalance: m.points_balance,
    lifetimePoints: m.lifetime_points,
    tier: m.tier ?? settings?.tiers[0]?.name ?? null,
    redeemableValue: settings ? Math.round(m.points_balance * settings.point_value * 100) / 100 : undefined,
    metadata: m.metadata,
    createdAt: m.created_at,
    updatedAt: m.updated_at,
  };
}

async function findMember(ctx: ApiContext, ref: string) {
  const q = ctx.admin.from("loyalty_members").select(MEMBER_COLUMNS).eq("org_id", ctx.orgId).eq("environment", ctx.environment);
  const { data } = isUuid(ref) ? await q.eq("id", ref).maybeSingle() : await q.eq("external_id", ref).maybeSingle();
  if (!data) throw notFound(`Loyalty member '${ref}'`);
  return data as Record<string, any>;
}

async function apply(ctx: ApiContext, memberId: string, type: string, points: number, amount: number | null, reference: string | undefined, description: string | undefined, settings: Settings) {
  const { data, error } = await ctx.admin.rpc("loyalty_apply", {
    p_member_id: memberId,
    p_type: type,
    p_points: points,
    p_amount: amount,
    p_reference: reference ?? null,
    p_description: description ?? null,
    p_tiers: settings.tiers,
  });
  if (error) {
    if (error.message.includes("insufficient_points")) throw new ApiError(422, "insufficient_points", "The member doesn't have enough points.");
    if (error.message.includes("member_not_found")) throw notFound("Loyalty member");
    throw error;
  }
  const row = (data as { balance: number; lifetime: number; tier: string; transaction_id: string; duplicate: boolean }[])[0];
  return { transactionId: row.transaction_id, pointsBalance: row.balance, lifetimePoints: row.lifetime, tier: row.tier, duplicate: row.duplicate };
}

export const loyaltyService: ServiceModule = {
  key: "loyalty",
  routes: [
    {
      method: "GET",
      path: "/settings",
      summary: "Get program settings",
      async handler(ctx) {
        return mapSettings(await getSettings(ctx));
      },
    },
    {
      method: "PUT",
      path: "/settings",
      summary: "Update program settings",
      body: { pointsPerUnit: 1, spendUnit: 100, pointValue: 1, minRedeemPoints: 100, tiers: [{ name: "Bronze", minPoints: 0, multiplier: 1 }, { name: "Gold", minPoints: 10000, multiplier: 1.5 }] },
      async handler(ctx) {
        const body = await ctx.json();
        const current = await getSettings(ctx);
        const tiersRaw = body.tiers === undefined ? current.tiers : arr<Record<string, unknown>>(body, "tiers", { min: 1, max: 10 });
        const tiers = tiersRaw
          .map((t) => ({
            name: str(t, "name", { required: true, max: 40 })!,
            minPoints: num(t, "minPoints", { required: true, min: 0, int: true })!,
            multiplier: num(t, "multiplier", { min: 0.1, max: 10 }) ?? 1,
          }))
          .sort((a, b) => a.minPoints - b.minPoints);
        if (tiers[0].minPoints !== 0) throw validationError("The first tier must start at minPoints 0.");
        const next: Settings = {
          points_per_unit: num(body, "pointsPerUnit", { min: 0, max: 1000 }) ?? current.points_per_unit,
          spend_unit: num(body, "spendUnit", { min: 1 }) ?? current.spend_unit,
          point_value: num(body, "pointValue", { min: 0 }) ?? current.point_value,
          min_redeem_points: num(body, "minRedeemPoints", { min: 0, int: true }) ?? current.min_redeem_points,
          tiers,
        };
        const { error } = await ctx.admin
          .from("loyalty_settings")
          .upsert({ org_id: ctx.orgId, environment: ctx.environment, ...next, updated_at: new Date().toISOString() });
        if (error) throw error;
        return mapSettings(next);
      },
    },
    {
      method: "POST",
      path: "/members",
      summary: "Create (enrol) a member",
      description: "externalId is your own customer ID — use it in place of our member ID on every other endpoint.",
      body: { externalId: "cust_1029", name: "Adaeze Okafor", phone: "08031234567", email: "ada@example.com" },
      async handler(ctx) {
        const body = await ctx.json();
        const externalId = str(body, "externalId", { max: 120 });
        const meta = obj(body, "metadata");
        const { data, error } = await ctx.admin
          .from("loyalty_members")
          .insert({
            org_id: ctx.orgId,
            environment: ctx.environment,
            external_id: externalId ?? null,
            name: str(body, "name", { max: 200 }) ?? null,
            email: email(body, "email") ?? null,
            phone: phone(body, "phone") ?? null,
            metadata: meta,
            tier: (await getSettings(ctx)).tiers[0]?.name ?? null,
          })
          .select(MEMBER_COLUMNS)
          .single();
        if (error) {
          if (error.code === "23505") throw conflict(`A member with externalId '${externalId}' already exists.`);
          throw error;
        }
        return mapMember(data);
      },
    },
    {
      method: "GET",
      path: "/members",
      summary: "List members",
      query: { search: "Name, email, phone or externalId", tier: "Tier name", limit: "1–100", offset: "0+" },
      async handler(ctx) {
        const { limit, offset } = pagination(ctx.query);
        let q = ctx.admin
          .from("loyalty_members")
          .select(MEMBER_COLUMNS, { count: "exact" })
          .eq("org_id", ctx.orgId)
          .eq("environment", ctx.environment)
          .order("created_at", { ascending: false })
          .range(offset, offset + limit - 1);
        const search = ctx.query.get("search")?.trim().replace(/[%_,()\\]/g, " ");
        if (search) q = q.or(`name.ilike.%${search}%,email.ilike.%${search}%,phone.ilike.%${search}%,external_id.ilike.%${search}%`);
        const tier = ctx.query.get("tier");
        if (tier) q = q.eq("tier", tier);
        const { data, error, count } = await q;
        if (error) throw error;
        const settings = await getSettings(ctx);
        return { items: (data ?? []).map((m) => mapMember(m, settings)), pagination: { limit, offset, total: count ?? 0 } };
      },
    },
    {
      method: "GET",
      path: "/members/:member",
      summary: "Get a member",
      description: "':member' is our member ID or your externalId.",
      async handler(ctx) {
        const settings = await getSettings(ctx);
        const m = mapMember(await findMember(ctx, ctx.params.member), settings);
        const next = settings.tiers.find((t) => t.minPoints > m.lifetimePoints);
        return { ...m, nextTier: next ? { name: next.name, pointsNeeded: next.minPoints - m.lifetimePoints } : null };
      },
    },
    {
      method: "POST",
      path: "/members/:member/earn",
      summary: "Award points for a purchase",
      description: "Pass amount (spend; points calculated from your settings and the member's tier multiplier) or points directly. reference makes it idempotent.",
      body: { amount: 45000, reference: "order_8812" },
      async handler(ctx) {
        const body = await ctx.json();
        const settings = await getSettings(ctx);
        const member = await findMember(ctx, ctx.params.member);
        const amount = num(body, "amount", { min: 0 });
        let points = num(body, "points", { min: 1, max: 10_000_000, int: true });
        if (points === undefined) {
          if (amount === undefined) throw validationError("Send 'amount' (spend) or 'points'.");
          const tier = settings.tiers.find((t) => t.name === member.tier);
          points = Math.floor((amount / settings.spend_unit) * settings.points_per_unit * (tier?.multiplier ?? 1));
        }
        if (points <= 0) return { pointsAwarded: 0, pointsBalance: member.points_balance, note: "Spend too small to earn points." };
        const result = await apply(ctx, member.id, "earn", points, amount ?? null, str(body, "reference", { max: 120 }), str(body, "description", { max: 300 }), settings);
        return { pointsAwarded: points, ...result };
      },
    },
    {
      method: "POST",
      path: "/members/:member/redeem",
      summary: "Redeem points",
      description: "Returns the currency value of the redeemed points to apply as a discount. Fails with 422 if the balance is too low.",
      body: { points: 500, reference: "order_8813" },
      async handler(ctx) {
        const body = await ctx.json();
        const settings = await getSettings(ctx);
        const member = await findMember(ctx, ctx.params.member);
        const points = reqNum(body, "points", { min: 1, int: true });
        if (points < settings.min_redeem_points) throw validationError(`Minimum redemption is ${settings.min_redeem_points} points.`);
        const value = Math.round(points * settings.point_value * 100) / 100;
        const result = await apply(ctx, member.id, "redeem", points, value, str(body, "reference", { max: 120 }), str(body, "description", { max: 300 }), settings);
        return { pointsRedeemed: points, discountValue: value, ...result };
      },
    },
    {
      method: "POST",
      path: "/members/:member/adjust",
      summary: "Manually adjust a member's points",
      body: { points: -200, description: "Refunded order_8812" },
      async handler(ctx) {
        const body = await ctx.json();
        const settings = await getSettings(ctx);
        const member = await findMember(ctx, ctx.params.member);
        const points = reqNum(body, "points", { int: true, min: -10_000_000, max: 10_000_000 });
        if (points === 0) throw validationError("'points' can't be zero.");
        return apply(ctx, member.id, "adjust", points, null, str(body, "reference", { max: 120 }), str(body, "description", { max: 300 }) ?? "Manual adjustment", settings);
      },
    },
    {
      method: "GET",
      path: "/members/:member/transactions",
      summary: "A member's points history",
      async handler(ctx) {
        const member = await findMember(ctx, ctx.params.member);
        const { limit, offset } = pagination(ctx.query);
        const { data, error, count } = await ctx.admin
          .from("loyalty_transactions")
          .select("id, type, points, balance_after, amount, reference, description, created_at", { count: "exact" })
          .eq("member_id", member.id)
          .order("created_at", { ascending: false })
          .range(offset, offset + limit - 1);
        if (error) throw error;
        return {
          items: (data ?? []).map((t) => ({ id: t.id, type: t.type, points: t.points, balanceAfter: t.balance_after, amount: t.amount === null ? null : Number(t.amount), reference: t.reference, description: t.description, createdAt: t.created_at })),
          pagination: { limit, offset, total: count ?? 0 },
        };
      },
    },
  ],
};
