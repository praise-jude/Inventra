import "server-only";
import crypto from "node:crypto";
import { ApiError, validationError, type ServiceModule } from "@/lib/api-platform/types";
import { WALLET_PRICES } from "@/lib/api-platform/plans";
import { num, oneOf, reqStr, str } from "@/lib/api-platform/validate";
import { connectionFor, connectionRoutes } from "@/lib/api-platform/connections";
import { cloudinaryDelete, cloudinaryUpload } from "@/lib/api-platform/providers/connected";

export function imageUrl(cloudName: string, publicId: string, opts: { width?: number; height?: number; crop?: string; format?: string } = {}) {
  const parts = [opts.crop && `c_${opts.crop}`, opts.width && `w_${opts.width}`, opts.height && `h_${opts.height}`, `f_${opts.format ?? "auto"}`, "q_auto"].filter(Boolean);
  return `https://res.cloudinary.com/${cloudName}/image/upload/${parts.join(",")}/${publicId}`;
}

function variants(cloudName: string, publicId: string) {
  return {
    thumbnail: imageUrl(cloudName, publicId, { width: 200, height: 200, crop: "fill" }),
    medium: imageUrl(cloudName, publicId, { width: 800, crop: "limit" }),
    large: imageUrl(cloudName, publicId, { width: 1600, crop: "limit" }),
  };
}

function readFile(body: Record<string, unknown>) {
  const file = reqStr(body, "file", { max: 12_000_000 });
  if (!/^https:\/\//i.test(file) && !/^data:image\/[a-z0-9.+-]+;base64,/i.test(file)) {
    throw validationError("'file' must be an https:// image link or a data:image/...;base64 string.");
  }
  return file;
}

function readPublicId(body: Record<string, unknown>, field: string) {
  const value = str(body, field, { max: 200 });
  if (value && !/^[\w./-]+$/.test(value)) throw validationError(`'${field}' may contain only letters, numbers, dots, dashes, underscores and slashes.`);
  return value;
}

export const mediaService: ServiceModule = {
  key: "media",
  routes: [
    ...connectionRoutes({
      provider: "cloudinary",
      label: "Cloudinary",
      body: { cloudName: "my-shop", apiKey: "123456789012345", apiSecret: "…" },
      read(body) {
        const cloudName = reqStr(body, "cloudName", { max: 80 });
        if (!/^[\w-]+$/.test(cloudName)) throw validationError("'cloudName' may contain only letters, numbers, dashes and underscores.");
        return { credentials: { cloudName, apiKey: reqStr(body, "apiKey", { max: 80 }), apiSecret: reqStr(body, "apiSecret", { max: 120 }) }, hint: `Cloud ${cloudName}` };
      },
    }),
    {
      method: "POST",
      path: "/images",
      summary: "Upload an image",
      description: "Send an https link or a base64 data URI (up to about 9 MB). Returns the original link plus thumbnail, medium and large versions. Sandbox: nothing is uploaded.",
      cost: `₦${WALLET_PRICES.media_upload} per upload`,
      body: { file: "https://example.com/red-ankara.jpg", folder: "products", publicId: "red-ankara" },
      async handler(ctx) {
        const body = await ctx.json();
        const file = readFile(body);
        const folder = readPublicId(body, "folder");
        const publicId = readPublicId(body, "publicId");
        if (ctx.sandbox) {
          const id = [folder, publicId ?? `sandbox_${crypto.randomBytes(4).toString("hex")}`].filter(Boolean).join("/");
          return { publicId: id, url: imageUrl("sandbox", id), variants: variants("sandbox", id), status: "simulated", cost: 0 };
        }
        const creds = await connectionFor(ctx, "cloudinary", "Cloudinary");
        const cost = await ctx.charge("media_upload", 1, "Image upload");
        try {
          const image = await cloudinaryUpload(creds, { file, folder, publicId });
          return { ...image, variants: variants(creds.cloudName, image.publicId), cost };
        } catch (err) {
          await ctx.refund(cost, "Image upload failed — refunded");
          if (err instanceof ApiError) throw err;
          throw new ApiError(502, "upstream_error", "Cloudinary did not respond. You have not been charged.");
        }
      },
    },
    {
      method: "POST",
      path: "/images/url",
      summary: "Get a link to an image at any size",
      description: "Free. The image is resized the first time the link is opened.",
      body: { publicId: "products/red-ankara", width: 600, height: 600, crop: "fill", format: "webp" },
      async handler(ctx) {
        const body = await ctx.json();
        const publicId = readPublicId(body, "publicId");
        if (!publicId) throw validationError("'publicId' is required.");
        const width = num(body, "width", { min: 1, max: 4000, int: true });
        const height = num(body, "height", { min: 1, max: 4000, int: true });
        const crop = oneOf(body, "crop", ["fill", "fit", "limit", "pad"] as const, "fill");
        const format = oneOf(body, "format", ["auto", "webp", "avif", "jpg", "png"] as const, "auto");
        const cloudName = ctx.sandbox ? "sandbox" : (await connectionFor(ctx, "cloudinary", "Cloudinary")).cloudName;
        return { url: imageUrl(cloudName, publicId, { width, height, crop, format }) };
      },
    },
    {
      method: "POST",
      path: "/images/delete",
      summary: "Delete an image",
      body: { publicId: "products/red-ankara" },
      async handler(ctx) {
        const body = await ctx.json();
        const publicId = readPublicId(body, "publicId");
        if (!publicId) throw validationError("'publicId' is required.");
        if (ctx.sandbox) return { deleted: true, sandbox: true };
        return cloudinaryDelete(await connectionFor(ctx, "cloudinary", "Cloudinary"), publicId);
      },
    },
  ],
};
