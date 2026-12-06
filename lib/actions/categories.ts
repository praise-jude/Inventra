"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { userError } from "@/lib/user-error";

// Categories/suppliers are Manager-tier+ to mutate (owner/admin/manager) —
// `categories_insert/update/delete` RLS already enforces this at the
// database layer; this check exists for a clear error instead of a silent
// RLS no-op.
async function requireManagerOrgId() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw userError("Not authenticated");
  const { data: profile } = await supabase.from("profiles").select("org_id, role").eq("id", user.id).single();
  if (!profile) throw userError("No profile");
  if (!["owner", "admin", "manager"].includes(profile.role)) {
    throw userError("Only an owner, admin, or manager can manage categories.");
  }
  return { supabase, orgId: profile.org_id as string };
}

export interface CategoryInput {
  name: string;
  emoji?: string;
}

export async function createCategory(input: CategoryInput) {
  const { supabase, orgId } = await requireManagerOrgId();
  const name = input.name.trim();
  if (!name) throw userError("Category name is required.");

  const { data, error } = await supabase
    .from("categories")
    .insert({ org_id: orgId, name, emoji: input.emoji?.trim() || null })
    .select("id, name")
    .single();
  if (error) {
    if (error.code === "23505") throw userError("A category with this name already exists.");
    console.error("[Inventra] createCategory failed:", error);
    throw userError("Could not create the category.");
  }
  revalidatePath("/inventory/categories");
  revalidatePath("/products");
  return data;
}

export async function updateCategory(id: string, input: CategoryInput) {
  const { supabase } = await requireManagerOrgId();
  const name = input.name.trim();
  if (!name) throw userError("Category name is required.");

  const { error } = await supabase
    .from("categories")
    .update({ name, emoji: input.emoji?.trim() || null })
    .eq("id", id);
  if (error) {
    if (error.code === "23505") throw userError("A category with this name already exists.");
    console.error("[Inventra] updateCategory failed:", error);
    throw userError("Could not update the category.");
  }
  revalidatePath("/inventory/categories");
  revalidatePath("/products");
}

export async function deleteCategory(id: string) {
  const { supabase } = await requireManagerOrgId();

  const { count } = await supabase.from("products").select("id", { count: "exact", head: true }).eq("category_id", id);
  if ((count ?? 0) > 0) {
    throw userError(`${count} product${count === 1 ? "" : "s"} still use this category — reassign them first.`);
  }

  const { error } = await supabase.from("categories").delete().eq("id", id);
  if (error) {
    console.error("[Inventra] deleteCategory failed:", error);
    throw userError("Could not delete the category.");
  }
  revalidatePath("/inventory/categories");
  revalidatePath("/products");
}
