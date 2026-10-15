import "server-only";
import { notFound, validationError, type ApiContext, type ServiceModule } from "@/lib/api-platform/types";
import { pagination } from "@/lib/api-platform/validate";
import { assertQuota, formatBytes, putObject, readUpload, removeObjects, signedUrl, storageLimit, storageUsed } from "@/lib/api-platform/files";

const BUCKET_NAME = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

function bucketParam(ctx: ApiContext) {
  const b = ctx.params.bucket;
  if (!BUCKET_NAME.test(b)) throw validationError("Bucket names are 3–40 lowercase letters, numbers and hyphens.");
  return b;
}

function keyParam(ctx: ApiContext) {
  const k = ctx.params.key;
  if (!k || k.length > 500 || k.includes("..") || k.startsWith("/")) throw validationError("Object keys are 1–500 characters and can't contain '..' or start with '/'.");
  return k;
}

function mapObject(o: Record<string, any>) {
  return { bucket: o.bucket, key: o.object_key, size: Number(o.size_bytes), contentType: o.mime_type, checksum: o.checksum, metadata: o.metadata, createdAt: o.created_at };
}

async function findObject(ctx: ApiContext, bucket: string, key: string) {
  const { data } = await ctx.admin
    .from("api_files")
    .select("*")
    .eq("org_id", ctx.orgId)
    .eq("environment", ctx.environment)
    .eq("kind", "object")
    .eq("bucket", bucket)
    .eq("object_key", key)
    .is("deleted_at", null)
    .maybeSingle();
  if (!data) throw notFound(`Object '${bucket}/${key}'`);
  return data as Record<string, any>;
}

export const storageService: ServiceModule = {
  key: "storage",
  routes: [
    {
      method: "PUT",
      path: "/buckets/:bucket/objects/*key",
      summary: "Upload an object",
      description: "Send the raw file as the body with its Content-Type (or multipart field 'file'). Uploading to an existing key replaces it. Max 50 MB.",
      body: "<binary file>",
      async handler(ctx) {
        const bucket = bucketParam(ctx);
        const key = keyParam(ctx);
        const file = await readUpload(ctx, { defaultName: key.split("/").pop() });
        const { data: existing } = await ctx.admin
          .from("api_files")
          .select("id, storage_path, size_bytes")
          .eq("org_id", ctx.orgId)
          .eq("environment", ctx.environment)
          .eq("kind", "object")
          .eq("bucket", bucket)
          .eq("object_key", key)
          .is("deleted_at", null)
          .maybeSingle();
        await assertQuota(ctx, file.bytes.byteLength - Number(existing?.size_bytes ?? 0));
        const stored = await putObject(ctx, "object", file);
        if (existing) {
          await ctx.admin.from("api_files").update({ deleted_at: new Date().toISOString() }).eq("id", existing.id);
          await removeObjects(ctx, [existing.storage_path]);
        }
        const { data, error } = await ctx.admin
          .from("api_files")
          .insert({
            org_id: ctx.orgId,
            environment: ctx.environment,
            kind: "object",
            bucket,
            object_key: key,
            name: file.name,
            mime_type: file.mimeType,
            size_bytes: file.bytes.byteLength,
            storage_path: stored.path,
            checksum: stored.checksum,
          })
          .select("*")
          .single();
        if (error) {
          await removeObjects(ctx, [stored.path]);
          throw error;
        }
        return { ...mapObject(data), replaced: !!existing };
      },
    },
    {
      method: "GET",
      path: "/buckets/:bucket/objects/*key",
      summary: "Get an object's details and a download link",
      description: "Returns a signed URL valid for expiresIn seconds (default 3600, max 7 days). Add ?redirect=true to be redirected straight to the file.",
      query: { expiresIn: "Seconds, 60–604800", redirect: "true to 302 to the file" },
      async handler(ctx) {
        const obj = await findObject(ctx, bucketParam(ctx), keyParam(ctx));
        const expiresIn = Math.min(604_800, Math.max(60, Number(ctx.query.get("expiresIn")) || 3600));
        const link = await signedUrl(ctx, obj.storage_path, obj.name, expiresIn);
        if (ctx.query.get("redirect") === "true") return Response.redirect(link.url, 302);
        return { ...mapObject(obj), downloadUrl: link.url, expiresAt: link.expiresAt };
      },
    },
    {
      method: "DELETE",
      path: "/buckets/:bucket/objects/*key",
      summary: "Delete an object",
      async handler(ctx) {
        const obj = await findObject(ctx, bucketParam(ctx), keyParam(ctx));
        await ctx.admin.from("api_files").update({ deleted_at: new Date().toISOString() }).eq("id", obj.id);
        await removeObjects(ctx, [obj.storage_path]);
        return { deleted: true, bucket: obj.bucket, key: obj.object_key };
      },
    },
    {
      method: "GET",
      path: "/buckets/:bucket/objects",
      summary: "List objects in a bucket",
      query: { prefix: "Only keys starting with this", limit: "1–1000", offset: "0+" },
      async handler(ctx) {
        const bucket = bucketParam(ctx);
        const { limit, offset } = pagination(ctx.query, { limit: 100, max: 1000 });
        let q = ctx.admin
          .from("api_files")
          .select("*", { count: "exact" })
          .eq("org_id", ctx.orgId)
          .eq("environment", ctx.environment)
          .eq("kind", "object")
          .eq("bucket", bucket)
          .is("deleted_at", null)
          .order("object_key")
          .range(offset, offset + limit - 1);
        const prefix = ctx.query.get("prefix");
        if (prefix) q = q.like("object_key", `${prefix.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
        const { data, error, count } = await q;
        if (error) throw error;
        return { bucket, items: (data ?? []).map(mapObject), pagination: { limit, offset, total: count ?? 0 } };
      },
    },
    {
      method: "GET",
      path: "/buckets",
      summary: "List buckets",
      async handler(ctx) {
        const { data, error } = await ctx.admin
          .from("api_files")
          .select("bucket, size_bytes")
          .eq("org_id", ctx.orgId)
          .eq("environment", ctx.environment)
          .eq("kind", "object")
          .is("deleted_at", null)
          .limit(100000);
        if (error) throw error;
        const agg = new Map<string, { objects: number; bytes: number }>();
        for (const r of data ?? []) {
          const a = agg.get(r.bucket) ?? { objects: 0, bytes: 0 };
          a.objects++;
          a.bytes += Number(r.size_bytes);
          agg.set(r.bucket, a);
        }
        return [...agg.entries()].map(([bucket, a]) => ({ bucket, objects: a.objects, size: a.bytes })).sort((a, b) => a.bucket.localeCompare(b.bucket));
      },
    },
    {
      method: "GET",
      path: "/usage",
      summary: "Storage used against your plan allowance",
      async handler(ctx) {
        const used = await storageUsed(ctx);
        const limit = storageLimit(ctx);
        return { usedBytes: used, limitBytes: limit, used: formatBytes(used), limit: formatBytes(limit), percentUsed: Math.round((used / limit) * 1000) / 10 };
      },
    },
  ],
};
