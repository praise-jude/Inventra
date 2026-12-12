"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { logAudit } from "@/lib/actions/audit";
import { logError } from "@/lib/logger";
import { requirePermission } from "@/lib/permissions";
import { canAddProduct, canBulkImportExport, canDeleteProduct, canEditProduct, UpgradeRequiredError } from "@/lib/entitlements";
import { createApprovalRequest, getApprovalSettings } from "@/lib/approval-service";
import { userError } from "@/lib/user-error";
import {
  getProductDetail,
  findProductIdByCode,
  getProductsForExport,
  type ProductDetail,
  type ProductExportRow,
} from "@/lib/queries/products";

async function requireOrgId() {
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
  return {
    supabase,
    orgId: profile.org_id as string,
    userId: user.id,
    role: profile.role as string,
    actorName: `${profile.first_name} ${profile.last_name}`,
  };
}

export async function fetchProductDetail(id: string): Promise<ProductDetail | null> {
  return getProductDetail(id);
}

export interface ProductPickerRow {
  id: string;
  name: string;
  sku: string;
  barcode: string | null;
  emoji: string | null;
  qty: number;
  sellPrice: number;
}

// Search-as-you-type for the Sales/Supply Record "add product" pickers —
// same search_products() RPC getProductsPage() uses for the Products admin
// page, but capped small and called on demand instead of loading the whole
// active catalog into the browser upfront (what getProducts() does, fine
// for a small catalog but not one with thousands of SKUs). Mirrors
// royal-inventra/src/lib/actions/inventory.ts's searchProductsForPicker
// exactly — same shape, same RPC, same limit.
export async function searchProductsForPicker(query: string, limit = 20): Promise<ProductPickerRow[]> {
  const q = query.trim();
  if (!q) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("search_products", {
    p_search: q,
    p_active: true,
    p_limit: limit,
  });
  if (error) {
    console.error("[Inventra] searchProductsForPicker failed:", error);
    throw userError("Could not search products.");
  }
  return (
    (data ?? []) as unknown as {
      id: string;
      name: string;
      sku: string;
      barcode: string | null;
      emoji: string | null;
      qty_on_hand: number;
      sell_price: number;
    }[]
  ).map((p) => ({
    id: p.id,
    name: p.name,
    sku: p.sku,
    barcode: p.barcode,
    emoji: p.emoji,
    qty: p.qty_on_hand,
    sellPrice: Number(p.sell_price),
  }));
}

// The whole sellable catalogue, for the till to keep on the device so it
// can still find products (by name, SKU or barcode) when the network drops.
// Read through the signed-in session, so branch staff only get what they
// can already see.
export async function getOfflineCatalog(): Promise<ProductPickerRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("products")
    .select("id, name, sku, barcode, emoji, qty_on_hand, sell_price")
    .eq("is_active", true)
    .is("archived_at", null)
    .order("name")
    .limit(5000);
  if (error) {
    console.error("[Inventra] getOfflineCatalog failed:", error);
    throw userError("Could not load products for offline use.");
  }
  return (data ?? []).map((p) => ({
    id: p.id as string,
    name: p.name as string,
    sku: p.sku as string,
    barcode: (p.barcode as string | null) ?? null,
    emoji: (p.emoji as string | null) ?? null,
    qty: Number(p.qty_on_hand),
    sellPrice: Number(p.sell_price),
  }));
}

export async function lookupProductByCode(code: string): Promise<ProductDetail | null> {
  const id = await findProductIdByCode(code);
  if (!id) return null;
  return getProductDetail(id);
}

export async function exportProductsCsv(): Promise<ProductExportRow[]> {
  if (!(await canBulkImportExport())) throw new UpgradeRequiredError("Exporting your inventory requires a Premium subscription.");
  return getProductsForExport();
}

export interface CreateProductInput {
  name: string;
  description?: string;
  sku: string;
  barcode?: string;
  categoryId?: string;
  unit: string;
  costPrice: number;
  sellPrice: number;
  reorderLevel: number;
  supplierId?: string;
  warehouseId?: string;
  openingQty: number;
  imageUrl?: string;
}

export async function createProduct(input: CreateProductInput) {
  const { supabase, orgId, userId, role, actorName } = await requireOrgId();
  await requirePermission(supabase, "inventory", "create");
  if (!(await canAddProduct())) {
    throw new UpgradeRequiredError("You've reached your Free Plan limit of 20 products. Upgrade to Premium for unlimited products.");
  }

  const { data: product, error } = await supabase
    .from("products")
    .insert({
      org_id: orgId,
      name: input.name,
      description: input.description || null,
      sku: input.sku,
      barcode: input.barcode?.trim() || null,
      category_id: input.categoryId || null,
      unit: input.unit || "each",
      cost_price: input.costPrice,
      sell_price: input.sellPrice,
      reorder_level: input.reorderLevel,
      supplier_id: input.supplierId || null,
      warehouse_id: input.warehouseId || null,
      image_url: input.imageUrl || null,
      qty_on_hand: 0,
    })
    .select("id")
    .single();
  if (error) {
    if (error.code === "23505") throw userError("A product with this SKU or barcode already exists.");
    logError({ feature: "Products", action: "createProduct" }, "product insert failed", error);
    throw userError("Could not create the product.");
  }

  if (input.openingQty > 0) {
    // inventory:create and inventory:create_movement are independently
    // toggleable (role_permissions) — a role that can create products but
    // not movements would have this insert silently RLS-filtered to 0 rows
    // with no error, leaving qty_on_hand at 0 while the product itself
    // reports success. Surface it instead of failing silently.
    const { error: movementError } = await supabase.from("stock_movements").insert({
      org_id: orgId,
      product_id: product.id,
      warehouse_id: input.warehouseId || null,
      type: "received",
      qty_delta: input.openingQty,
      reason: "Opening stock",
      created_by: userId,
    });
    if (movementError) {
      throw userError("Product was created, but opening stock could not be recorded. Add it from the product page.");
    }
  }

  revalidatePath("/products");
  revalidatePath("/dashboard");

  await logAudit({
    orgId,
    actorId: userId,
    actorName,
    actorRole: role,
    action: "product.created",
    module: "Products",
    entityType: "product",
    entityId: product.id as string,
    entityLabel: input.name,
    newValue: { name: input.name, sku: input.sku, costPrice: input.costPrice, sellPrice: input.sellPrice, openingQty: input.openingQty },
    branchId: input.warehouseId || null,
  });

  return product.id as string;
}

export interface UpdateProductInput {
  name: string;
  description?: string;
  sku: string;
  barcode?: string;
  categoryId?: string;
  unit: string;
  brand?: string;
  costPrice: number;
  sellPrice: number;
  reorderLevel: number;
  supplierId?: string;
  warehouseId?: string;
  expiryDate?: string;
  imageUrl?: string;
}

// % change relative to the current value; a move away from a currently-zero
// price is always treated as needing approval when enabled (an "old value"
// of 0 makes a percentage meaningless — there's no safe "small change" case).
function pctChange(before: number, after: number): number {
  if (before === after) return 0;
  if (before === 0) return Infinity;
  return (Math.abs(after - before) / before) * 100;
}

// The actual write — shared by the immediate path (updateProduct, no
// approval needed) and the approved-request path (approvals.ts). Splitting
// "apply just the price fields" from "apply the rest of the form" would add
// real complexity for little benefit, so a price change over threshold holds
// the *entire* edit (name, SKU, etc. included) for approval, not just price.
export async function performUpdateProduct(
  supabase: SupabaseClient,
  ctx: { orgId: string; userId: string; role: string; actorName: string },
  id: string,
  input: UpdateProductInput,
): Promise<ProductDetail> {
  const { orgId, userId, role, actorName } = ctx;
  const name = input.name.trim();
  const sku = input.sku.trim();

  const { data: before } = await supabase
    .from("products")
    .select("name, sku, cost_price, sell_price")
    .eq("id", id)
    .maybeSingle();

  const { data: updated, error } = await supabase
    .from("products")
    .update({
      name,
      description: input.description?.trim() || null,
      sku,
      barcode: input.barcode?.trim() || null,
      category_id: input.categoryId || null,
      unit: input.unit || "each",
      brand: input.brand?.trim() || null,
      cost_price: input.costPrice,
      sell_price: input.sellPrice,
      reorder_level: input.reorderLevel,
      supplier_id: input.supplierId || null,
      warehouse_id: input.warehouseId || null,
      expiry_date: input.expiryDate || null,
      image_url: input.imageUrl || null,
    })
    .eq("id", id)
    .eq("org_id", orgId)
    .select("id")
    .maybeSingle();
  if (error) {
    if (error.code === "23505") throw userError("A product with this SKU or barcode already exists.");
    logError({ feature: "Products", action: "updateProduct" }, "product update failed", error);
    throw userError("Could not update the product.");
  }
  // A Postgres UPDATE that matches zero rows (wrong id, or blocked by RLS)
  // returns no error at all — without this check the caller would show a
  // false "Product updated" success while nothing changed in the database.
  if (!updated) {
    throw userError("Could not update the product — it may have been deleted or you no longer have access to it.");
  }

  revalidatePath("/products");
  revalidatePath("/dashboard");

  await logAudit({
    orgId,
    actorId: userId,
    actorName,
    actorRole: role,
    action: "product.updated",
    module: "Products",
    entityType: "product",
    entityId: id,
    entityLabel: name,
    previousValue: before ? { name: before.name, sku: before.sku, costPrice: before.cost_price, sellPrice: before.sell_price } : null,
    newValue: { name, sku, costPrice: input.costPrice, sellPrice: input.sellPrice },
    branchId: input.warehouseId || null,
  });

  const fresh = await getProductDetail(id);
  if (!fresh) throw userError("Product updated, but could not reload its details.");
  return fresh;
}

export interface UpdateProductResult {
  status: "updated" | "pending_approval";
  product?: ProductDetail;
  approvalRequestId?: string;
}

export async function updateProduct(id: string, input: UpdateProductInput): Promise<UpdateProductResult> {
  const ctx = await requireOrgId();
  const { supabase, orgId, userId, role, actorName } = ctx;
  await requirePermission(supabase, "inventory", "edit");
  if (!(await canEditProduct())) throw new UpgradeRequiredError("Editing inventory requires a Premium subscription.");
  const name = input.name.trim();
  const sku = input.sku.trim();
  if (!name) throw userError("Product name is required.");
  if (!sku) throw userError("SKU is required.");

  const { data: clash } = await supabase
    .from("products")
    .select("id")
    .eq("org_id", orgId)
    .eq("sku", sku)
    .neq("id", id)
    .maybeSingle();
  if (clash) throw userError("Another product already uses this SKU.");

  const { data: current } = await supabase.from("products").select("name, cost_price, sell_price").eq("id", id).maybeSingle();

  const settings = await getApprovalSettings(supabase, orgId);
  const priceChangePct = current
    ? Math.max(pctChange(Number(current.cost_price), input.costPrice), pctChange(Number(current.sell_price), input.sellPrice))
    : 0;
  const needsApproval =
    !!settings?.price_change_approval_enabled &&
    priceChangePct > Number(settings.price_change_threshold_pct) &&
    role !== "owner" &&
    role !== "admin";

  if (needsApproval) {
    const requestId = await createApprovalRequest(supabase, {
      orgId,
      entityType: "price_change",
      entityId: id,
      requestedBy: userId,
      payload: { productId: id, input, before: current },
      notifyTitle: "Price change needs approval",
      notifyBody: `${actorName} wants to change prices on "${current?.name ?? name}" (${priceChangePct === Infinity ? ">100" : priceChangePct.toFixed(0)}% change).`,
    });
    return { status: "pending_approval", approvalRequestId: requestId };
  }

  const product = await performUpdateProduct(supabase, { orgId, userId, role, actorName }, id, input);
  return { status: "updated", product };
}

export async function archiveProduct(id: string) {
  const { supabase, orgId, userId, role, actorName } = await requireOrgId();
  await requirePermission(supabase, "inventory", "edit");
  if (!(await canEditProduct())) throw new UpgradeRequiredError("Archiving inventory requires a Premium subscription.");
  const { data: product } = await supabase.from("products").select("name").eq("id", id).maybeSingle();
  const { data: archived, error } = await supabase
    .from("products")
    .update({ archived_at: new Date().toISOString() })
    .eq("id", id)
    .eq("org_id", orgId)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!archived) throw userError("Could not archive the product — it may have been deleted or you no longer have access to it.");
  revalidatePath("/products");
  revalidatePath("/dashboard");

  await logAudit({
    orgId,
    actorId: userId,
    actorName,
    actorRole: role,
    action: "product.archived",
    module: "Products",
    entityType: "product",
    entityId: id,
    entityLabel: product?.name ?? id,
  });
}

export async function setProductActive(id: string, isActive: boolean): Promise<ProductDetail> {
  const { supabase, orgId, userId, role, actorName } = await requireOrgId();
  await requirePermission(supabase, "inventory", "edit");
  const { data: updated, error } = await supabase
    .from("products")
    .update({ is_active: isActive })
    .eq("id", id)
    .eq("org_id", orgId)
    .select("id, name")
    .maybeSingle();
  if (error) {
    logError({ feature: "Products", action: "setProductActive" }, "product active-flag update failed", error);
    throw userError("Could not update the product's status.");
  }
  if (!updated) throw userError("Could not update the product — it may have been deleted or you no longer have access to it.");

  revalidatePath("/products");
  revalidatePath("/dashboard");

  await logAudit({
    orgId,
    actorId: userId,
    actorName,
    actorRole: role,
    action: "product.updated",
    module: "Products",
    entityType: "product",
    entityId: id,
    entityLabel: updated.name,
    previousValue: { isActive: !isActive },
    newValue: { isActive },
  });

  const fresh = await getProductDetail(id);
  if (!fresh) throw userError("Product updated, but could not reload its details.");
  return fresh;
}

export async function deleteProduct(id: string) {
  const { supabase, orgId, userId, role, actorName } = await requireOrgId();
  await requirePermission(supabase, "inventory", "delete");
  if (!(await canDeleteProduct())) throw new UpgradeRequiredError("Deleting inventory requires a Premium subscription.");

  const { count } = await supabase
    .from("stock_movements")
    .select("id", { count: "exact", head: true })
    .eq("product_id", id);
  if ((count ?? 0) > 0) {
    throw userError("This product has stock/sale history — use Archive instead to keep its records intact.");
  }

  const { data: product } = await supabase.from("products").select("name").eq("id", id).maybeSingle();

  const { data: deleted, error } = await supabase
    .from("products")
    .delete()
    .eq("id", id)
    .eq("org_id", orgId)
    .select("id")
    .maybeSingle();
  if (error) {
    logError({ feature: "Products", action: "deleteProduct" }, "product delete failed", error);
    throw userError("Could not delete the product.");
  }
  if (!deleted) throw userError("Could not delete the product — it may have already been removed.");
  revalidatePath("/products");
  revalidatePath("/dashboard");

  await logAudit({
    orgId,
    actorId: userId,
    actorName,
    actorRole: role,
    action: "product.deleted",
    module: "Products",
    entityType: "product",
    entityId: id,
    entityLabel: product?.name ?? id,
  });
}

export async function duplicateProduct(id: string) {
  const { supabase } = await requireOrgId();
  await requirePermission(supabase, "inventory", "create");
  if (!(await canAddProduct())) {
    throw new UpgradeRequiredError("You've reached your Free Plan limit of 20 products. Upgrade to Premium for unlimited products.");
  }
  const { data: original, error } = await supabase.from("products").select("*").eq("id", id).single();
  if (error) throw error;

  const {
    id: _id,
    created_at: _createdAt,
    updated_at: _updatedAt,
    status: _status,
    qty_on_hand: _qtyOnHand,
    qty_reserved: _qtyReserved,
    qty_damaged: _qtyDamaged,
    qty_returned: _qtyReturned,
    barcode: _barcode,
    ...rest
  } = original;
  void _id;
  void _createdAt;
  void _updatedAt;
  void _status;
  void _qtyOnHand;
  void _qtyReserved;
  void _qtyDamaged;
  void _qtyReturned;
  void _barcode;

  const { data: clashes } = await supabase
    .from("products")
    .select("sku")
    .eq("org_id", rest.org_id)
    .ilike("sku", `${rest.sku}-COPY%`);
  const takenSkus = new Set((clashes ?? []).map((p) => p.sku));
  let sku = `${rest.sku}-COPY`;
  if (takenSkus.has(sku)) {
    let i = 1;
    while (takenSkus.has(`${rest.sku}-COPY${i}`)) i++;
    sku = `${rest.sku}-COPY${i}`;
  }

  const { data: copy, error: insertError } = await supabase
    .from("products")
    .insert({
      ...rest,
      sku,
      name: `${rest.name} (copy)`,
      qty_on_hand: 0,
      qty_reserved: 0,
      qty_damaged: 0,
      qty_returned: 0,
    })
    .select("id")
    .single();
  if (insertError) throw insertError;

  revalidatePath("/products");
  return copy.id as string;
}

export async function uploadProductImage(formData: FormData) {
  const { supabase, orgId } = await requireOrgId();
  // Shared by both the Add and Edit product forms, so either permission
  // suffices — this only needed to happen before the actual product
  // create/update call started enforcing requirePermission itself.
  const [{ data: canCreate }, { data: canEdit }] = await Promise.all([
    supabase.rpc("has_permission", { p_module: "inventory", p_action: "create" }),
    supabase.rpc("has_permission", { p_module: "inventory", p_action: "edit" }),
  ]);
  if (!canCreate && !canEdit) {
    throw userError("You don't have permission to do that.");
  }

  const file = formData.get("file");
  if (!(file instanceof File)) throw userError("No file provided.");
  if (!file.type.startsWith("image/")) throw userError("Only image files are allowed.");
  if (file.size > 5 * 1024 * 1024) throw userError("Image must be under 5MB.");

  const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
  const path = `${orgId}/${crypto.randomUUID()}.${ext}`;

  const { error } = await supabase.storage.from("product-images").upload(path, file, {
    contentType: file.type,
    upsert: false,
  });
  if (error) {
    logError({ feature: "Products", action: "uploadProductImage" }, "product image upload failed", error);
    throw userError("Could not upload the image.");
  }

  const { data } = supabase.storage.from("product-images").getPublicUrl(path);
  return data.publicUrl;
}

export interface ImportProductRow {
  name?: string;
  sku?: string;
  barcode?: string;
  description?: string;
  brand?: string;
  category?: string;
  supplier?: string;
  warehouse?: string;
  unit?: string;
  cost_price?: string;
  sell_price?: string;
  reorder_level?: string;
  qty_on_hand?: string;
  expiry_date?: string;
  image_url?: string;
}

export interface ImportResult {
  created: number;
  updated: number;
  failed: number;
  errors: { row: number; message: string }[];
}

export async function importProductsCsv(rows: ImportProductRow[]): Promise<ImportResult> {
  const { supabase, orgId, userId, role, actorName } = await requireOrgId();
  await requirePermission(supabase, "inventory", "create");
  if (!(await canBulkImportExport())) throw new UpgradeRequiredError("Bulk importing products requires a Premium subscription.");
  const result: ImportResult = { created: 0, updated: 0, failed: 0, errors: [] };

  const [{ data: categories }, { data: suppliers }, { data: warehouses }, { data: existingProducts }] = await Promise.all([
    supabase.from("categories").select("id, name").eq("org_id", orgId),
    supabase.from("suppliers").select("id, name").eq("org_id", orgId),
    supabase.from("warehouses").select("id, name").eq("org_id", orgId),
    supabase.from("products").select("id, sku").eq("org_id", orgId),
  ]);
  const categoryByName = new Map((categories ?? []).map((c) => [c.name.toLowerCase(), c.id]));
  const supplierByName = new Map((suppliers ?? []).map((s) => [s.name.toLowerCase(), s.id]));
  const warehouseByName = new Map((warehouses ?? []).map((w) => [w.name.toLowerCase(), w.id]));
  // Prefetched once up front instead of one existence-check query per CSV
  // row — kept updated as rows are inserted so a duplicate SKU later in the
  // same file still resolves to an update rather than a unique-constraint error.
  const productIdBySku = new Map((existingProducts ?? []).map((p) => [p.sku, p.id]));

  async function resolveCategoryId(name: string | undefined): Promise<string | null> {
    const trimmed = name?.trim();
    if (!trimmed) return null;
    const existing = categoryByName.get(trimmed.toLowerCase());
    if (existing) return existing;
    const { data, error } = await supabase.from("categories").insert({ org_id: orgId, name: trimmed }).select("id").single();
    if (error || !data) return null;
    categoryByName.set(trimmed.toLowerCase(), data.id);
    return data.id;
  }

  async function resolveSupplierId(name: string | undefined): Promise<string | null> {
    const trimmed = name?.trim();
    if (!trimmed) return null;
    const existing = supplierByName.get(trimmed.toLowerCase());
    if (existing) return existing;
    const { data, error } = await supabase.from("suppliers").insert({ org_id: orgId, name: trimmed }).select("id").single();
    if (error || !data) return null;
    supplierByName.set(trimmed.toLowerCase(), data.id);
    return data.id;
  }

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rowNum = i + 2; // header is row 1
    try {
      const name = row.name?.trim();
      const sku = row.sku?.trim();
      if (!name) throw userError("Missing product name.");
      if (!sku) throw userError("Missing SKU.");

      const costPrice = row.cost_price ? Number(row.cost_price) : 0;
      const sellPrice = row.sell_price ? Number(row.sell_price) : 0;
      const reorderLevel = row.reorder_level ? Number(row.reorder_level) : 0;
      if ([costPrice, sellPrice, reorderLevel].some((n) => Number.isNaN(n))) {
        throw userError("Cost price, sell price, and reorder level must be numbers.");
      }

      const categoryId = await resolveCategoryId(row.category);
      const supplierId = await resolveSupplierId(row.supplier);
      const warehouseId = row.warehouse?.trim() ? warehouseByName.get(row.warehouse.trim().toLowerCase()) ?? null : null;

      const existingId = productIdBySku.get(sku);

      if (existingId) {
        const { error } = await supabase
          .from("products")
          .update({
            name,
            description: row.description?.trim() || null,
            barcode: row.barcode?.trim() || null,
            brand: row.brand?.trim() || null,
            category_id: categoryId,
            supplier_id: supplierId,
            warehouse_id: warehouseId,
            unit: row.unit?.trim() || "each",
            cost_price: costPrice,
            sell_price: sellPrice,
            reorder_level: reorderLevel,
            image_url: row.image_url?.trim() || null,
          })
          .eq("id", existingId);
        if (error) throw new Error(error.message);
        result.updated++;
      } else {
        const qtyOnHand = row.qty_on_hand ? Number(row.qty_on_hand) : 0;
        const { data: created, error } = await supabase
          .from("products")
          .insert({
            org_id: orgId,
            name,
            sku,
            description: row.description?.trim() || null,
            barcode: row.barcode?.trim() || null,
            brand: row.brand?.trim() || null,
            category_id: categoryId,
            supplier_id: supplierId,
            warehouse_id: warehouseId,
            unit: row.unit?.trim() || "each",
            cost_price: costPrice,
            sell_price: sellPrice,
            reorder_level: reorderLevel,
            expiry_date: row.expiry_date?.trim() || null,
            image_url: row.image_url?.trim() || null,
            qty_on_hand: 0,
          })
          .select("id")
          .single();
        if (error || !created) throw new Error(error?.message ?? "Insert failed.");
        productIdBySku.set(sku, created.id);

        if (qtyOnHand > 0) {
          const { error: movementError } = await supabase.from("stock_movements").insert({
            org_id: orgId,
            product_id: created.id,
            warehouse_id: warehouseId,
            type: "received",
            qty_delta: qtyOnHand,
            reason: "CSV import — opening stock",
            created_by: userId,
          });
          if (movementError) throw userError("Product created, but opening stock could not be recorded.");
        }
        result.created++;
      }
    } catch (err) {
      result.failed++;
      result.errors.push({ row: rowNum, message: err instanceof Error ? err.message : "Unknown error." });
    }
  }

  revalidatePath("/products");
  revalidatePath("/dashboard");

  if (result.created > 0 || result.updated > 0) {
    await logAudit({
      orgId,
      actorId: userId,
      actorName,
      actorRole: role,
      action: "product.imported",
      module: "Products",
      entityType: "product",
      entityLabel: `CSV import (${result.created} created, ${result.updated} updated, ${result.failed} failed)`,
      newValue: { created: result.created, updated: result.updated, failed: result.failed },
    });
  }

  return result;
}
