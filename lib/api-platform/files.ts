import "server-only";
import crypto from "node:crypto";
import { ApiError, badRequest, validationError, type ApiContext } from "@/lib/api-platform/types";
import { SANDBOX_LIMITS } from "@/lib/api-platform/plans";

// Shared upload/quota/signed-URL plumbing for the Documents and Storage
// APIs. Files live in the private `api-files` Supabase Storage bucket under
// {org}/{env}/{kind}/{uuid} — never at a caller-chosen path, so object keys
// can't escape an org's prefix.

export const BUCKET = "api-files";
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
const BLOCKED_TYPES = new Set(["application/x-msdownload", "application/x-msdos-program", "application/x-sh", "application/x-executable"]);

export interface IncomingFile {
  bytes: Uint8Array;
  mimeType: string;
  name: string;
  fields: Record<string, string>;
}

// Accepts multipart/form-data (field "file"), a raw body with Content-Type,
// or JSON { contentBase64, mimeType, name }.
export async function readUpload(ctx: ApiContext, opts: { defaultName?: string } = {}): Promise<IncomingFile> {
  const type = ctx.req.headers.get("content-type") ?? "";
  const declared = Number(ctx.req.headers.get("content-length") ?? 0);
  if (declared > MAX_FILE_BYTES + 1024 * 64) throw new ApiError(413, "payload_too_large", "Files can be at most 50 MB.");

  let file: IncomingFile;
  if (type.startsWith("multipart/form-data")) {
    const form = await ctx.req.formData().catch(() => {
      throw badRequest("Could not read the multipart form.");
    });
    const blob = form.get("file");
    if (!(blob instanceof File)) throw validationError("Send the file in a form field named 'file'.");
    const fields: Record<string, string> = {};
    for (const [k, v] of form.entries()) if (typeof v === "string") fields[k] = v;
    file = { bytes: new Uint8Array(await blob.arrayBuffer()), mimeType: blob.type || "application/octet-stream", name: fields.name || blob.name || opts.defaultName || "file", fields };
  } else if (type.startsWith("application/json")) {
    const body = await ctx.json();
    if (typeof body.contentBase64 !== "string" || !body.contentBase64) throw validationError("'contentBase64' is required for JSON uploads.");
    const bytes = Buffer.from(body.contentBase64, "base64");
    const fields: Record<string, string> = {};
    for (const [k, v] of Object.entries(body)) if (typeof v === "string" && k !== "contentBase64") fields[k] = v;
    for (const [k, v] of Object.entries(body)) if (Array.isArray(v) || (v && typeof v === "object")) fields[k] = JSON.stringify(v);
    file = { bytes: new Uint8Array(bytes), mimeType: String(body.mimeType ?? "application/octet-stream"), name: String(body.name ?? opts.defaultName ?? "file"), fields };
  } else {
    const buf = new Uint8Array(await ctx.req.arrayBuffer());
    file = { bytes: buf, mimeType: type.split(";")[0] || "application/octet-stream", name: ctx.query.get("name") ?? opts.defaultName ?? "file", fields: Object.fromEntries(ctx.query.entries()) };
  }
  if (file.bytes.byteLength === 0) throw validationError("The file is empty.");
  if (file.bytes.byteLength > MAX_FILE_BYTES) throw new ApiError(413, "payload_too_large", "Files can be at most 50 MB.");
  if (BLOCKED_TYPES.has(file.mimeType)) throw validationError("Executable files can't be stored.");
  file.name = file.name.replace(/[\\/\r\n\0]/g, "_").slice(0, 200) || "file";
  return file;
}

export async function storageUsed(ctx: ApiContext): Promise<number> {
  let total = 0;
  for (let page = 0; page < 200; page++) {
    const { data, error } = await ctx.admin
      .from("api_files")
      .select("size_bytes")
      .eq("org_id", ctx.orgId)
      .eq("environment", ctx.environment)
      .is("deleted_at", null)
      .range(page * 1000, page * 1000 + 999);
    if (error) throw error;
    total += (data ?? []).reduce((s, r) => s + Number(r.size_bytes), 0);
    if (!data || data.length < 1000) break;
  }
  return total;
}

export function storageLimit(ctx: ApiContext): number {
  return ctx.sandbox ? SANDBOX_LIMITS.storageBytes : ctx.plan.storageBytes;
}

export async function assertQuota(ctx: ApiContext, incoming: number) {
  const used = await storageUsed(ctx);
  const limit = storageLimit(ctx);
  if (used + incoming > limit) {
    throw new ApiError(402, "storage_quota_exceeded", `This upload would exceed your ${formatBytes(limit)} storage allowance (${formatBytes(used)} used). Delete files or upgrade your plan.`);
  }
}

export async function putObject(ctx: ApiContext, kind: "document" | "object", file: IncomingFile): Promise<{ path: string; checksum: string }> {
  const path = `${ctx.orgId}/${ctx.environment}/${kind}/${crypto.randomUUID()}`;
  const { error } = await ctx.admin.storage.from(BUCKET).upload(path, file.bytes, { contentType: file.mimeType, upsert: false });
  if (error) throw new ApiError(500, "storage_error", "Could not store the file. Please retry.");
  return { path, checksum: crypto.createHash("sha256").update(file.bytes).digest("hex") };
}

export async function signedUrl(ctx: ApiContext, path: string, name: string, expiresIn = 3600) {
  const { data, error } = await ctx.admin.storage.from(BUCKET).createSignedUrl(path, expiresIn, { download: name });
  if (error || !data) throw new ApiError(500, "storage_error", "Could not create a download link.");
  return { url: data.signedUrl, expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString() };
}

export async function removeObjects(ctx: ApiContext, paths: string[]) {
  if (paths.length === 0) return;
  const { error } = await ctx.admin.storage.from(BUCKET).remove(paths);
  if (error) console.error("[Inventra] storage remove failed:", error);
}

export function formatBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}
