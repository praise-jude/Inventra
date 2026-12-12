"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { logAudit } from "@/lib/actions/audit";
import { logError } from "@/lib/logger";
import { requirePermission } from "@/lib/permissions";
import { canCreateSale, canEditSale, canVoidSale, UpgradeRequiredError } from "@/lib/entitlements";
import { createApprovalRequest, getApprovalSettings } from "@/lib/approval-service";
import { checkAndSendStockAlerts } from "@/lib/slack-service";
import { getSaleDetail, type SaleDetail } from "@/lib/queries/sales";
import { userError } from "@/lib/user-error";

interface SalesCtx {
  supabase: SupabaseClient;
  orgId: string;
  userId: string;
  role: string;
  actorName: string;
}

async function requireSalesOrgId(): Promise<SalesCtx> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw userError("Not authenticated");
  const { data: profile } = await supabase
    .from("profiles")
    .select("org_id, role, first_name, last_name")
    .eq("id", user.id)
    .single();
  if (!profile) throw userError("No profile");
  if (profile.role === "warehouse") throw userError("Warehouse accounts can't record sales.");
  return {
    supabase,
    orgId: profile.org_id as string,
    userId: user.id,
    role: profile.role as string,
    actorName: `${profile.first_name} ${profile.last_name}`,
  };
}

export async function fetchSaleDetail(id: string): Promise<SaleDetail | null> {
  return getSaleDetail(id);
}

export interface SaleLineInput {
  productId: string;
  qty: number;
  discountPct: number;
}

export interface RecordSaleInput {
  customerId?: string;
  warehouseId?: string;
  items: SaleLineInput[];
  paymentMethod: string;
  notes?: string;
  // Offline till: the id the device gave the sale and when it was really
  // made. The id makes a resend harmless (same id = same sale); soldAt keeps
  // the day's reports and cash register right when it's sent hours later.
  clientId?: string;
  soldAt?: string;
  offline?: boolean;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Only a real uuid, so a bad device value can't land in the id column.
function offlineSaleId(input: RecordSaleInput): string | null {
  return input.clientId && UUID_RE.test(input.clientId) ? input.clientId.toLowerCase() : null;
}

// The time the device says the sale happened, kept only if it's sensible:
// not in the future (5 minutes' clock drift allowed) and not over 30 days old.
function offlineSoldAt(input: RecordSaleInput): string | null {
  if (!input.soldAt) return null;
  const t = Date.parse(input.soldAt);
  if (!Number.isFinite(t)) return null;
  const now = Date.now();
  if (t > now + 5 * 60_000 || t < now - 30 * 86_400_000) return null;
  return new Date(t).toISOString();
}

interface ComputedSale {
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  total: number;
  maxDiscountPct: number;
  lines: { productId: string; qty: number; warehouseId: string | null; unitPrice: number }[];
}

async function computeSale(supabase: SupabaseClient, orgId: string, input: RecordSaleInput): Promise<ComputedSale> {
  if (input.items.length === 0) throw userError("Add at least one product to the sale.");
  for (const item of input.items) {
    if (item.qty <= 0) throw userError("Quantity must be greater than zero.");
    if (item.discountPct < 0 || item.discountPct > 100) throw userError("Discount must be between 0 and 100%.");
  }

  const productIds = input.items.map((i) => i.productId);
  const [{ data: products, error: prodError }, { data: org, error: orgError }] = await Promise.all([
    supabase.from("products").select("id, name, sell_price, qty_on_hand, warehouse_id, is_active").in("id", productIds),
    supabase.from("organizations").select("tax_rate").eq("id", orgId).single(),
  ]);
  if (prodError || !products) throw userError("Could not load the selected products.");
  if (orgError || !org) throw userError("Could not load tax settings.");

  const productById = new Map(products.map((p) => [p.id, p]));

  let subtotal = 0;
  let discountAmount = 0;
  let maxDiscountPct = 0;
  const lines: ComputedSale["lines"] = [];

  for (const item of input.items) {
    const product = productById.get(item.productId);
    if (!product) throw userError("One of the selected products no longer exists.");
    if (!product.is_active) throw userError(`"${product.name}" is inactive and can't be sold — reactivate it first.`);
    // An offline sale has already happened: the goods left the shop. Record
    // it even if stock now shows less (two tills sold the last one offline),
    // rather than lose the money. Stock goes negative and shows as out of stock.
    if (!input.offline && item.qty > product.qty_on_hand) {
      throw userError(`Only ${product.qty_on_hand} of "${product.name}" in stock.`);
    }
    maxDiscountPct = Math.max(maxDiscountPct, item.discountPct);
    const lineSubtotal = Number(product.sell_price) * item.qty;
    const lineDiscount = lineSubtotal * (item.discountPct / 100);
    const lineTotal = lineSubtotal - lineDiscount;
    subtotal += lineSubtotal;
    discountAmount += lineDiscount;
    lines.push({
      productId: item.productId,
      qty: item.qty,
      warehouseId: product.warehouse_id,
      unitPrice: item.qty > 0 ? lineTotal / item.qty : 0,
    });
  }

  const taxableAmount = subtotal - discountAmount;
  const taxAmount = taxableAmount * (Number(org.tax_rate) / 100);
  const total = taxableAmount + taxAmount;
  if (total <= 0) throw userError("Sale total must be greater than zero.");

  return { subtotal, discountAmount, taxAmount, total, maxDiscountPct, lines };
}

// The actual writes — shared by the immediate path (recordSale, no approval
// needed) and the approved-request path (approvals.ts, run with the
// approving manager's session but attributed to the original requester).
export async function performRecordSale(
  supabase: SupabaseClient,
  ctx: { orgId: string; userId: string; role: string; actorName: string },
  input: RecordSaleInput,
  computed: ComputedSale,
): Promise<string> {
  const { orgId, userId, role, actorName } = ctx;
  const { subtotal, discountAmount, taxAmount, total, lines } = computed;
  const clientId = offlineSaleId(input);
  const soldAt = offlineSoldAt(input);

  // Sent before? Same id = same sale. Finish whatever didn't save last time
  // (the network can drop between the writes) and return it, never a copy.
  if (clientId) {
    const { data: existing } = await supabase.from("sales").select("id").eq("id", clientId).maybeSingle();
    if (existing) {
      await finishOfflineSale(supabase, { orgId, userId }, clientId, input, computed);
      return clientId;
    }
  }

  const { data: sale, error: saleError } = await supabase
    .from("sales")
    .insert({
      ...(clientId ? { id: clientId } : {}),
      ...(soldAt ? { created_at: soldAt } : {}),
      org_id: orgId,
      customer_id: input.customerId || null,
      warehouse_id: input.warehouseId || null,
      subtotal,
      discount_amount: discountAmount,
      tax_amount: taxAmount,
      total,
      notes: input.notes?.trim() || null,
      created_by: userId,
    })
    .select("id")
    .single();
  // Two sends of the same offline sale racing: the other one won. Finish it.
  if (saleError?.code === "23505" && clientId) {
    await finishOfflineSale(supabase, { orgId, userId }, clientId, input, computed);
    return clientId;
  }
  if (saleError || !sale) {
    logError({ feature: "Sales", action: "recordSale" }, "sales insert failed", saleError);
    throw userError("Could not record the sale.");
  }

  // Neither depends on the other's result, both only need sale.id — was
  // sequential (payment, then stock), now parallel.
  const [{ error: payError }, { error: movementError }] = await Promise.all([
    supabase.from("sale_payments").insert({ org_id: orgId, sale_id: sale.id, method: input.paymentMethod, amount: total }),
    supabase.from("stock_movements").insert(
      lines.map((l) => ({
        org_id: orgId,
        product_id: l.productId,
        warehouse_id: l.warehouseId,
        type: "sale",
        qty_delta: -l.qty,
        unit_price: l.unitPrice,
        sale_id: sale.id,
        created_by: userId,
      })),
    ),
  ]);
  if (payError) {
    logError({ feature: "Sales", action: "recordSale" }, "payment insert failed", payError);
    throw userError("Could not record the sale's payment.");
  }
  if (movementError) {
    logError({ feature: "Sales", action: "recordSale" }, "stock_movements insert failed", movementError);
    throw userError("Could not update stock for this sale.");
  }

  // Fire-and-forget — a Slack outage must never block recording the sale.
  void checkAndSendStockAlerts(supabase, orgId, lines.map((l) => l.productId));

  revalidatePath("/sales");
  revalidatePath("/dashboard");
  revalidatePath("/products");
  revalidatePath("/inventory");

  // Fire-and-forget, matching royal-inventra's lib/actions/sales.ts — the
  // sale is already fully committed (sales+payments+stock_movements all
  // succeeded) by this point; an audit-log write is compliance bookkeeping,
  // not something the cashier should wait on.
  void logAudit({
    orgId,
    actorId: userId,
    actorName,
    actorRole: role,
    action: "sale.created",
    module: "Sales",
    entityType: "sale",
    entityId: sale.id as string,
    entityLabel: `Sale of ${lines.length} item${lines.length === 1 ? "" : "s"} — ${total.toFixed(2)}`,
    newValue: { total, subtotal, discountAmount, taxAmount, itemCount: lines.length, paymentMethod: input.paymentMethod },
    branchId: input.warehouseId || null,
  });

  return sale.id as string;
}

// Adds the payment and stock lines of an offline sale if they're missing.
// Each part is checked on its own, so running this twice changes nothing.
async function finishOfflineSale(
  supabase: SupabaseClient,
  ctx: { orgId: string; userId: string },
  saleId: string,
  input: RecordSaleInput,
  computed: ComputedSale,
) {
  const [{ count: payments }, { count: movements }] = await Promise.all([
    supabase.from("sale_payments").select("id", { count: "exact", head: true }).eq("sale_id", saleId),
    supabase.from("stock_movements").select("id", { count: "exact", head: true }).eq("sale_id", saleId),
  ]);
  if (!payments) {
    const { error } = await supabase
      .from("sale_payments")
      .insert({ org_id: ctx.orgId, sale_id: saleId, method: input.paymentMethod, amount: computed.total });
    if (error) {
      logError({ feature: "Sales", action: "finishOfflineSale" }, "payment insert failed", error);
      throw userError("Could not record the sale's payment.");
    }
  }
  if (!movements) {
    const { error } = await supabase.from("stock_movements").insert(
      computed.lines.map((l) => ({
        org_id: ctx.orgId,
        product_id: l.productId,
        warehouse_id: l.warehouseId,
        type: "sale",
        qty_delta: -l.qty,
        unit_price: l.unitPrice,
        sale_id: saleId,
        created_by: ctx.userId,
      })),
    );
    if (error) {
      logError({ feature: "Sales", action: "finishOfflineSale" }, "stock_movements insert failed", error);
      throw userError("Could not update stock for this sale.");
    }
  }
}

export interface RecordSaleResult {
  status: "created" | "pending_approval";
  saleId?: string;
  approvalRequestId?: string;
}

export async function recordSale(input: RecordSaleInput): Promise<RecordSaleResult> {
  const ctx = await requireSalesOrgId();
  const { supabase, orgId, userId, role, actorName } = ctx;
  await requirePermission(supabase, "sales", "create");
  if (!(await canCreateSale())) {
    throw new UpgradeRequiredError("You've reached your Free Plan limit of 300 sales. Upgrade to Premium for unlimited sales.");
  }

  const computed = await computeSale(supabase, orgId, input);
  const clientId = offlineSaleId(input);

  // An offline sale that was already sent: return it, don't make a copy or
  // a second approval request.
  if (clientId) {
    const { data: existing } = await supabase.from("sales").select("id").eq("id", clientId).maybeSingle();
    if (existing) {
      await finishOfflineSale(supabase, { orgId, userId }, clientId, input, computed);
      return { status: "created", saleId: clientId };
    }
    const { data: waiting } = await supabase
      .from("approval_requests")
      .select("id")
      .eq("org_id", orgId)
      .eq("payload->input->>clientId", clientId)
      .maybeSingle();
    if (waiting) return { status: "pending_approval", approvalRequestId: waiting.id as string };
  }

  const settings = await getApprovalSettings(supabase, orgId);
  const needsApproval =
    !!settings?.discount_approval_enabled && computed.maxDiscountPct > Number(settings.discount_threshold_pct);

  if (needsApproval) {
    const requestId = await createApprovalRequest(supabase, {
      orgId,
      entityType: "discount",
      requestedBy: userId,
      payload: { input, computed },
      notifyTitle: "Discount needs approval",
      notifyBody: `${actorName} wants to apply a ${computed.maxDiscountPct}% discount on a sale of ${computed.total.toFixed(2)}.`,
    });
    return { status: "pending_approval", approvalRequestId: requestId };
  }

  const saleId = await performRecordSale(supabase, { orgId, userId, role, actorName }, input, computed);
  return { status: "created", saleId };
}

export interface UpdateSaleInput {
  customerId?: string;
  notes?: string;
  paymentMethod?: string;
}

export async function updateSale(id: string, input: UpdateSaleInput) {
  const { supabase, orgId, userId, role, actorName } = await requireSalesOrgId();
  await requirePermission(supabase, "sales", "edit");
  if (!(await canEditSale())) throw new UpgradeRequiredError("Editing sales requires a Premium subscription.");

  // customerId is only touched when the caller explicitly sends it — the
  // Sales UI no longer collects a customer at all, so leaving it undefined
  // must preserve whatever the sale already had rather than blanking it out.
  const updatePayload: Record<string, unknown> = {
    notes: input.notes?.trim() || null,
  };
  if (input.customerId !== undefined) {
    updatePayload.customer_id = input.customerId || null;
    if (input.customerId) updatePayload.walk_in_name = null;
  }

  const { data: updated, error: saleError } = await supabase
    .from("sales")
    .update(updatePayload)
    .eq("id", id)
    .select("id")
    .maybeSingle();
  if (saleError) {
    logError({ feature: "Sales", action: "updateSale" }, "sales update failed", saleError);
    throw userError("Could not update the sale.");
  }
  if (!updated) throw userError("Sale not found, or you don't have permission to edit it.");

  if (input.paymentMethod) {
    const { data: payments, error: payFetchError } = await supabase
      .from("sale_payments")
      .select("id")
      .eq("sale_id", id);
    if (payFetchError) {
      logError({ feature: "Sales", action: "updateSale" }, "payments fetch failed", payFetchError);
      throw userError("Could not update the sale's payment method.");
    }
    if ((payments ?? []).length === 1) {
      const { error: payError } = await supabase
        .from("sale_payments")
        .update({ method: input.paymentMethod })
        .eq("id", payments![0].id);
      if (payError) {
        logError({ feature: "Sales", action: "updateSale" }, "payments update failed", payError);
        throw userError("Could not update the sale's payment method.");
      }
    }
  }

  revalidatePath("/sales");

  await logAudit({
    orgId,
    actorId: userId,
    actorName,
    actorRole: role,
    action: "sale.updated",
    module: "Sales",
    entityType: "sale",
    entityId: id,
    entityLabel: `Sale ${id.slice(0, 8)}`,
    newValue: { customerId: input.customerId ?? null, paymentMethod: input.paymentMethod ?? null },
  });
}

// The actual void — shared by the immediate path (deleteSale, no approval
// needed) and the approved-request path (approvals.ts).
export async function performDeleteSale(
  supabase: SupabaseClient,
  ctx: { orgId: string; userId: string; role: string; actorName: string },
  sale: { id: string; total: number },
): Promise<void> {
  const { orgId, userId, role, actorName } = ctx;

  // Deleting each stock_movements row fires the reverse_stock_movement
  // trigger, which restores qty_on_hand — no manual compensating entry
  // needed. The sales row delete then cascades to sale_payments.
  //
  // A DELETE that RLS silently filters to 0 rows returns no error at all —
  // if this role has sales:delete but not inventory:delete_movement
  // (independently configurable via role_permissions), the movements would
  // never get removed, but without this check the sale row would still be
  // deleted right after, permanently desyncing the stock ledger.
  const { count: movementCount } = await supabase
    .from("stock_movements")
    .select("id", { count: "exact", head: true })
    .eq("sale_id", sale.id);
  if ((movementCount ?? 0) > 0) {
    const { data: deletedMovements, error: movementsError } = await supabase
      .from("stock_movements")
      .delete()
      .eq("sale_id", sale.id)
      .select("id");
    if (movementsError) {
      logError({ feature: "Sales", action: "deleteSale" }, "stock_movements delete failed", movementsError);
      throw userError("Could not reverse this sale's stock impact.");
    }
    if (!deletedMovements || deletedMovements.length === 0) {
      throw userError("Could not reverse this sale's stock impact — you may be missing the permission needed to delete stock movements.");
    }
  }

  const { error: deleteError } = await supabase.from("sales").delete().eq("id", sale.id);
  if (deleteError) {
    logError({ feature: "Sales", action: "deleteSale" }, "sales delete failed", deleteError);
    throw userError("Could not delete the sale.");
  }

  revalidatePath("/sales");
  revalidatePath("/dashboard");
  revalidatePath("/products");

  await logAudit({
    orgId,
    actorId: userId,
    actorName,
    actorRole: role,
    action: "sale.voided",
    module: "Sales",
    entityType: "sale",
    entityId: sale.id,
    entityLabel: `Sale ${sale.id.slice(0, 8)}`,
    previousValue: { total: sale.total },
  });
}

export interface DeleteSaleResult {
  status: "deleted" | "pending_approval";
  approvalRequestId?: string;
}

export async function deleteSale(id: string, reason?: string): Promise<DeleteSaleResult> {
  const ctx = await requireSalesOrgId();
  const { supabase, orgId, userId, role, actorName } = ctx;
  await requirePermission(supabase, "sales", "delete");
  if (!(await canVoidSale())) throw new UpgradeRequiredError("Voiding sales requires a Premium subscription.");

  const { data: sale, error: saleError } = await supabase.from("sales").select("id, total").eq("id", id).maybeSingle();
  if (saleError) {
    logError({ feature: "Sales", action: "deleteSale" }, "sale fetch failed", saleError);
    throw userError("Could not load this sale.");
  }
  if (!sale) throw userError("Sale not found.");

  // Owner/admin are always full-access (has_permission()'s own rule) — a
  // void threshold is meant to catch a manager's own void, not gate the
  // people who'd be the ones approving it anyway.
  const settings = await getApprovalSettings(supabase, orgId);
  const needsApproval =
    !!settings?.void_approval_enabled &&
    Number(sale.total) > Number(settings.void_threshold_amount) &&
    role !== "owner" &&
    role !== "admin";

  if (needsApproval) {
    const requestId = await createApprovalRequest(supabase, {
      orgId,
      entityType: "void_sale",
      entityId: id,
      requestedBy: userId,
      payload: { saleId: id, total: sale.total },
      reason,
      notifyTitle: "Void needs approval",
      notifyBody: `${actorName} wants to void a sale worth ${Number(sale.total).toFixed(2)}.`,
    });
    return { status: "pending_approval", approvalRequestId: requestId };
  }

  await performDeleteSale(supabase, { orgId, userId, role, actorName }, sale as { id: string; total: number });
  return { status: "deleted" };
}
