"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { isAdminRole, isManagerRole } from "@/lib/roles";
import { canManageBranches, canTransferProduct, UpgradeRequiredError } from "@/lib/entitlements";
import { logAudit } from "@/lib/actions/audit";
import { logError } from "@/lib/logger";
import { getProductsInWarehouse, type WarehouseProductOption } from "@/lib/queries/inventory";
import { userError } from "@/lib/user-error";

export async function fetchProductsInWarehouse(warehouseId: string): Promise<WarehouseProductOption[]> {
  return getProductsInWarehouse(warehouseId);
}

// Branch/warehouse create/edit/archive/delete is owner/admin only —
// `warehouses_insert/update/delete` RLS already enforces this at the
// database layer, this just gives a clear error instead of a silent RLS
// no-op.
async function requireAdminOrgId() {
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
  if (!isAdminRole(profile.role)) {
    throw userError("Only an owner or admin can manage branches.");
  }
  return {
    supabase,
    orgId: profile.org_id as string,
    userId: user.id,
    role: profile.role as string,
    actorName: `${profile.first_name} ${profile.last_name}`,
  };
}

// Transferring stock between branches is a day-to-day inventory operation,
// not branch administration — it stays manager-tier+, distinct from the
// admin-only gate above.
async function requireManagerOrgId() {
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
  if (!isManagerRole(profile.role)) {
    throw userError("Only an owner, admin, or manager can transfer stock.");
  }
  return {
    supabase,
    orgId: profile.org_id as string,
    userId: user.id,
    role: profile.role as string,
    actorName: `${profile.first_name} ${profile.last_name}`,
  };
}

export interface WarehouseInput {
  name: string;
  address?: string;
  country?: string;
  state?: string;
  phone?: string;
  managerProfileId?: string;
  capacity?: number;
}

function normalize(input: WarehouseInput) {
  return {
    name: input.name.trim(),
    address: input.address?.trim() || null,
    country: input.country?.trim() || null,
    state: input.state?.trim() || null,
    phone: input.phone?.trim() || null,
    manager_profile_id: input.managerProfileId || null,
    capacity: input.capacity && input.capacity > 0 ? input.capacity : null,
  };
}

export async function createWarehouse(input: WarehouseInput) {
  const { supabase, orgId, userId, role, actorName } = await requireAdminOrgId();
  if (!(await canManageBranches())) throw new UpgradeRequiredError("Managing branches requires a Premium subscription.");
  const values = normalize(input);
  if (!values.name) throw userError("Branch name is required.");

  const { data, error } = await supabase
    .from("warehouses")
    .insert({ org_id: orgId, ...values })
    .select("id, name")
    .single();
  if (error) {
    logError({ feature: "Branches", action: "createWarehouse" }, "branch insert failed", error);
    throw userError("Could not create the branch.");
  }
  revalidatePath("/inventory/warehouses");
  revalidatePath("/settings/branches");
  revalidatePath("/products");

  await logAudit({
    orgId,
    actorId: userId,
    actorName,
    actorRole: role,
    action: "branch.created",
    module: "Branches",
    entityType: "warehouse",
    entityId: data.id,
    entityLabel: data.name,
    newValue: values,
    branchId: data.id,
    branchName: data.name,
  });

  return data;
}

export async function updateWarehouse(id: string, input: WarehouseInput) {
  const { supabase, orgId, userId, role, actorName } = await requireAdminOrgId();
  if (!(await canManageBranches())) throw new UpgradeRequiredError("Managing branches requires a Premium subscription.");
  const values = normalize(input);
  if (!values.name) throw userError("Branch name is required.");

  const { data: before } = await supabase.from("warehouses").select("name, address, phone, capacity").eq("id", id).maybeSingle();

  const { error } = await supabase.from("warehouses").update(values).eq("id", id);
  if (error) {
    logError({ feature: "Branches", action: "updateWarehouse" }, "branch update failed", error);
    throw userError("Could not update the branch.");
  }
  revalidatePath("/inventory/warehouses");
  revalidatePath("/settings/branches");
  revalidatePath("/products");

  await logAudit({
    orgId,
    actorId: userId,
    actorName,
    actorRole: role,
    action: "branch.updated",
    module: "Branches",
    entityType: "warehouse",
    entityId: id,
    entityLabel: values.name,
    previousValue: before,
    newValue: values,
    branchId: id,
    branchName: values.name,
  });
}

export async function archiveWarehouse(id: string) {
  const { supabase, orgId, userId, role, actorName } = await requireAdminOrgId();
  const { data: warehouse } = await supabase.from("warehouses").select("name").eq("id", id).maybeSingle();
  const { error } = await supabase.from("warehouses").update({ status: "inactive" }).eq("id", id);
  if (error) {
    logError({ feature: "Branches", action: "archiveWarehouse" }, "branch archive failed", error);
    throw userError("Could not archive the branch.");
  }
  revalidatePath("/inventory/warehouses");
  revalidatePath("/settings/branches");
  revalidatePath("/products");

  await logAudit({
    orgId,
    actorId: userId,
    actorName,
    actorRole: role,
    action: "branch.updated",
    module: "Branches",
    entityType: "warehouse",
    entityId: id,
    entityLabel: warehouse?.name ?? id,
    previousValue: { status: "active" },
    newValue: { status: "inactive" },
    branchId: id,
    branchName: warehouse?.name ?? null,
  });
}

export async function reactivateWarehouse(id: string) {
  const { supabase, orgId, userId, role, actorName } = await requireAdminOrgId();
  const { data: warehouse } = await supabase.from("warehouses").select("name").eq("id", id).maybeSingle();
  const { error } = await supabase.from("warehouses").update({ status: "active" }).eq("id", id);
  if (error) {
    logError({ feature: "Branches", action: "reactivateWarehouse" }, "branch reactivate failed", error);
    throw userError("Could not reactivate the branch.");
  }
  revalidatePath("/inventory/warehouses");
  revalidatePath("/settings/branches");
  revalidatePath("/products");

  await logAudit({
    orgId,
    actorId: userId,
    actorName,
    actorRole: role,
    action: "branch.updated",
    module: "Branches",
    entityType: "warehouse",
    entityId: id,
    entityLabel: warehouse?.name ?? id,
    previousValue: { status: "inactive" },
    newValue: { status: "active" },
    branchId: id,
    branchName: warehouse?.name ?? null,
  });
}

// Deletes a branch. One with no history is removed completely. One with past
// sales, stock movements or supply records can't be removed without breaking
// those records, so it is marked deleted instead: it disappears from the
// Branches page and every branch list, and old records keep its name.
export async function deleteWarehouse(id: string) {
  const { supabase, orgId, userId, role, actorName } = await requireAdminOrgId();
  const { data: warehouse } = await supabase.from("warehouses").select("name").eq("id", id).eq("org_id", orgId).maybeSingle();
  if (!warehouse) throw userError("Branch not found.");

  // Products still on sale here must move first (archived ones don't count).
  const { count } = await supabase.from("products").select("id", { count: "exact", head: true }).eq("warehouse_id", id).is("archived_at", null);
  if ((count ?? 0) > 0) {
    throw userError(`${count} product${count === 1 ? "" : "s"} still assigned to this branch — reassign or transfer them first.`);
  }

  // Staff assigned to this branch lose the assignment either way (the
  // database sets profiles.branch_id to null), same as a hard delete.
  const { error } = await supabase.from("warehouses").delete().eq("id", id).eq("org_id", orgId);
  let kept = false;
  if (error) {
    // 23503 = foreign_key_violation: sales/stock/supply history points here.
    if (error.code !== "23503") {
      logError({ feature: "Branches", action: "deleteWarehouse" }, "branch delete failed", error);
      throw userError("Could not delete the branch.");
    }
    const { error: softError } = await supabase
      .from("warehouses")
      .update({ deleted_at: new Date().toISOString(), status: "inactive", branch_code: null, branch_code_expires_at: null })
      .eq("id", id)
      .eq("org_id", orgId);
    if (softError) {
      logError({ feature: "Branches", action: "deleteWarehouse" }, "branch soft delete failed", softError);
      throw userError("This branch has sales, stock, or expense history tied to it and can't be deleted yet — archive it instead.");
    }
    await supabase.from("profiles").update({ branch_id: null }).eq("branch_id", id).eq("org_id", orgId);
    kept = true;
  }

  revalidatePath("/inventory/warehouses");
  revalidatePath("/settings/branches");
  revalidatePath("/products");

  await logAudit({
    orgId,
    actorId: userId,
    actorName,
    actorRole: role,
    action: "branch.deleted",
    module: "Branches",
    entityType: "warehouse",
    entityId: id,
    entityLabel: warehouse.name,
    previousValue: { name: warehouse.name },
    newValue: kept ? { deleted: true, historyKept: true } : { deleted: true },
    branchId: null,
    branchName: warehouse.name,
  });
}

export async function transferWarehouseStock(productId: string, toWarehouseId: string, reason?: string) {
  const { supabase, orgId, userId, role, actorName } = await requireManagerOrgId();
  if (!(await canTransferProduct())) throw new UpgradeRequiredError("Transferring stock between branches requires a Premium subscription.");

  const { data: product, error: productError } = await supabase
    .from("products")
    .select("id, name, warehouse_id, qty_on_hand")
    .eq("id", productId)
    .eq("org_id", orgId)
    .maybeSingle();
  if (productError) throw productError;
  if (!product) throw userError("Product not found.");
  if (product.warehouse_id === toWarehouseId) throw userError("Product is already in that warehouse.");

  const { data: toWarehouse } = await supabase.from("warehouses").select("name").eq("id", toWarehouseId).maybeSingle();

  const { error: updateError } = await supabase
    .from("products")
    .update({ warehouse_id: toWarehouseId })
    .eq("id", productId)
    .eq("org_id", orgId);
  if (updateError) {
    logError({ feature: "Inventory", action: "transferWarehouseStock" }, "product warehouse update failed", updateError);
    throw userError("Could not transfer the product.");
  }

  const { error: movementError } = await supabase.from("stock_movements").insert({
    org_id: orgId,
    product_id: productId,
    warehouse_id: toWarehouseId,
    type: "transfer",
    qty_delta: 0,
    reason: reason?.trim() || `Transferred ${product.qty_on_hand} units to another warehouse`,
    created_by: userId,
  });
  if (movementError) {
    logError({ feature: "Inventory", action: "transferWarehouseStock" }, "movement insert failed", movementError);
    throw userError("Product was moved, but the audit log entry could not be recorded.");
  }

  revalidatePath("/inventory/warehouses");
  revalidatePath("/inventory/movements");
  revalidatePath("/products");

  await logAudit({
    orgId,
    actorId: userId,
    actorName,
    actorRole: role,
    action: "stock.transferred",
    module: "Inventory",
    entityType: "product",
    entityId: productId,
    entityLabel: product.name,
    previousValue: { warehouseId: product.warehouse_id },
    newValue: { warehouseId: toWarehouseId, qty: product.qty_on_hand },
    branchId: toWarehouseId,
    branchName: toWarehouse?.name ?? null,
  });
}

// Branch signup codes — the self-service replacement for the old Team
// invite flow (see 20260803200000_branch_code_signup.sql). Whoever enters
// this code at signup joins this exact org/branch directly as 'manager',
// active, no approval step, so generating one is admin-only, same tier as
// the rest of branch administration above.
export interface BranchCodeResult {
  code: string;
}

export async function generateBranchCode(warehouseId: string): Promise<BranchCodeResult> {
  const { supabase, orgId, userId, role, actorName } = await requireAdminOrgId();

  const { data: warehouse } = await supabase.from("warehouses").select("name").eq("id", warehouseId).eq("org_id", orgId).maybeSingle();
  if (!warehouse) throw userError("Branch not found.");

  const { data: codeData, error: codeError } = await supabase.rpc("generate_branch_code");
  if (codeError || !codeData) {
    logError({ feature: "Branches", action: "generateBranchCode" }, "generate_branch_code RPC failed", codeError);
    throw userError("Could not generate a signup code.");
  }

  const { error } = await supabase.from("warehouses").update({ branch_code: codeData }).eq("id", warehouseId).eq("org_id", orgId);
  if (error) {
    logError({ feature: "Branches", action: "generateBranchCode" }, "branch_code update failed", error);
    throw userError("Could not save the signup code.");
  }
  revalidatePath("/settings/branches");
  revalidatePath("/inventory/warehouses");

  void logAudit({
    orgId,
    actorId: userId,
    actorName,
    actorRole: role,
    action: "branch.updated",
    module: "Branches",
    entityType: "warehouse",
    entityId: warehouseId,
    entityLabel: warehouse.name,
    newValue: { branchCodeGenerated: true },
    branchId: warehouseId,
    branchName: warehouse.name,
  });

  return { code: codeData as string };
}

// Revokes a signup code (clears it) — the Owner/Admin's way to invalidate a
// leaked or no-longer-needed code, matching "expire only if the Owner
// chooses" (there's no automatic expiry by default; branch_code_expires_at
// stays null until explicitly set).
export async function revokeBranchCode(warehouseId: string): Promise<void> {
  const { supabase, orgId, userId, role, actorName } = await requireAdminOrgId();

  const { data: warehouse } = await supabase.from("warehouses").select("name").eq("id", warehouseId).eq("org_id", orgId).maybeSingle();
  if (!warehouse) throw userError("Branch not found.");

  const { error } = await supabase
    .from("warehouses")
    .update({ branch_code: null, branch_code_expires_at: null })
    .eq("id", warehouseId)
    .eq("org_id", orgId);
  if (error) {
    logError({ feature: "Branches", action: "revokeBranchCode" }, "branch_code clear failed", error);
    throw userError("Could not revoke the signup code.");
  }
  revalidatePath("/settings/branches");
  revalidatePath("/inventory/warehouses");

  void logAudit({
    orgId,
    actorId: userId,
    actorName,
    actorRole: role,
    action: "branch.updated",
    module: "Branches",
    entityType: "warehouse",
    entityId: warehouseId,
    entityLabel: warehouse.name,
    newValue: { branchCodeRevoked: true },
    branchId: warehouseId,
    branchName: warehouse.name,
  });
}
