import "server-only";
import bwipjs from "bwip-js/node";
import { generateEan13 } from "@/lib/barcode";
import { validationError, type ServiceModule } from "@/lib/api-platform/types";
import { bool, num, oneOf, reqStr, str } from "@/lib/api-platform/validate";
import { findProduct, mapProduct } from "@/lib/api-platform/services/shared";

const SYMBOLOGIES = {
  qrcode: "qrcode",
  ean13: "ean13",
  ean8: "ean8",
  upca: "upca",
  upce: "upce",
  code128: "code128",
  code39: "code39",
  itf14: "itf14",
  gs1_128: "gs1-128",
  datamatrix: "datamatrix",
  pdf417: "pdf417",
  aztec: "azteccode",
  isbn: "isbn",
} as const;
type Symbology = keyof typeof SYMBOLOGIES;
const SYMBOLOGY_KEYS = Object.keys(SYMBOLOGIES) as Symbology[];
const TWO_D: Symbology[] = ["qrcode", "datamatrix", "pdf417", "aztec"];

interface RenderInput {
  type: Symbology;
  text: string;
  format: "svg" | "png";
  scale: number;
  height: number;
  includeText: boolean;
  errorCorrection: "L" | "M" | "Q" | "H";
  color: string;
  background: string;
}

function readRenderInput(src: Record<string, unknown>): RenderInput {
  const type = oneOf(src, "type", SYMBOLOGY_KEYS, "qrcode");
  const text = reqStr(src, "text", { max: type === "qrcode" ? 2000 : 500 });
  const color = (str(src, "color", { max: 7 }) ?? "000000").replace("#", "");
  const background = (str(src, "background", { max: 7 }) ?? "FFFFFF").replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(color) || !/^[0-9a-fA-F]{6}$/.test(background)) {
    throw validationError("'color' and 'background' must be 6-digit hex colours, e.g. 000000.");
  }
  return {
    type,
    text,
    format: oneOf(src, "format", ["svg", "png"] as const, "svg"),
    scale: num(src, "scale", { min: 1, max: 10, int: true }) ?? 3,
    height: num(src, "height", { min: 5, max: 60 }) ?? 12,
    includeText: bool(src, "includeText", !TWO_D.includes(type)),
    errorCorrection: oneOf(src, "errorCorrection", ["L", "M", "Q", "H"] as const, "M"),
    color,
    background,
  };
}

async function render(input: RenderInput): Promise<{ mimeType: string; svg?: string; png?: Buffer }> {
  const options = {
    bcid: SYMBOLOGIES[input.type],
    text: input.text,
    scale: input.scale,
    includetext: input.includeText,
    textxalign: "center" as const,
    barcolor: input.color,
    backgroundcolor: input.background,
    ...(TWO_D.includes(input.type) ? {} : { height: input.height }),
    ...(input.type === "qrcode" ? { eclevel: input.errorCorrection } : {}),
    paddingwidth: 4,
    paddingheight: 4,
  };
  try {
    if (input.format === "svg") return { mimeType: "image/svg+xml", svg: bwipjs.toSVG(options) };
    return { mimeType: "image/png", png: await bwipjs.toBuffer(options) };
  } catch (err) {
    // bwip-js throws descriptive errors for bad input (wrong length, bad
    // check digit, unsupported characters) — surface them as 422s.
    const message = err instanceof Error ? err.message.replace(/^bwipp\.\w+#\d+:\s*/, "") : "Invalid barcode text.";
    throw validationError(`Can't encode this text as ${input.type}: ${message}`);
  }
}

// GS1 mod-10 check digit, shared by EAN-8/13, UPC-A and ITF-14.
function gs1CheckDigit(body: string): number {
  const sum = body
    .split("")
    .reverse()
    .reduce((acc, d, i) => acc + Number(d) * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10;
}

export function validateCode(code: string) {
  const digits = code.replace(/\s|-/g, "");
  const lengths: Record<number, string> = { 8: "ean8", 12: "upca", 13: "ean13", 14: "itf14" };
  if (/^\d+$/.test(digits) && lengths[digits.length]) {
    const expected = gs1CheckDigit(digits.slice(0, -1));
    const actual = Number(digits.slice(-1));
    return {
      code: digits,
      type: lengths[digits.length],
      valid: expected === actual,
      checkDigit: { expected, actual },
      ...(digits.length === 13 ? { gs1Prefix: digits.slice(0, 3), isIsbn: /^97[89]/.test(digits) } : {}),
    };
  }
  if (/^[\x20-\x7e]+$/.test(code)) {
    return { code, type: "code128", valid: true, note: "Not a GS1 numeric code; encodable as Code 128 (or QR)." };
  }
  return { code, type: "qrcode", valid: true, note: "Contains non-ASCII characters; only QR/DataMatrix can encode it." };
}

export const barcodeService: ServiceModule = {
  key: "barcode",
  routes: [
    {
      method: "POST",
      path: "/generate",
      summary: "Generate a barcode or QR code",
      description: "Returns an SVG string or a base64 PNG. Types: " + SYMBOLOGY_KEYS.join(", ") + ".",
      body: { type: "qrcode", text: "https://www.royalinventra.com.ng/p/SKU-001", format: "png", scale: 4, errorCorrection: "M" },
      response: { type: "qrcode", format: "png", mimeType: "image/png", data: "iVBORw0KGgo…", dataUri: "data:image/png;base64,iVBOR…" },
      async handler(ctx) {
        const input = readRenderInput(await ctx.json());
        const out = await render(input);
        const data = out.svg ?? out.png!.toString("base64");
        return {
          type: input.type,
          text: input.text,
          format: input.format,
          mimeType: out.mimeType,
          data,
          dataUri: out.svg ? `data:image/svg+xml;base64,${Buffer.from(out.svg).toString("base64")}` : `data:image/png;base64,${data}`,
        };
      },
    },
    {
      method: "GET",
      path: "/image",
      summary: "Get a barcode or QR code as an image",
      description: "Same options as POST /generate, as query parameters. Responds with the raw image (image/png or image/svg+xml).",
      query: { type: "qrcode | ean13 | code128 | …", text: "Text to encode", format: "png | svg", scale: "1–10" },
      async handler(ctx) {
        const input = readRenderInput(Object.fromEntries(ctx.query.entries()));
        const out = await render(input);
        const body = out.svg ?? new Uint8Array(out.png!);
        return new Response(body, {
          headers: { "Content-Type": out.mimeType, "Cache-Control": "private, max-age=86400" },
        });
      },
    },
    {
      method: "POST",
      path: "/batch",
      summary: "Generate up to 50 codes in one call",
      body: { format: "svg", items: [{ type: "ean13", text: "5901234123457" }, { type: "qrcode", text: "INV-2026-0042" }] },
      async handler(ctx) {
        const body = await ctx.json();
        const items = Array.isArray(body.items) ? body.items : [];
        if (items.length === 0 || items.length > 50) throw validationError("'items' must contain 1 to 50 entries.");
        const results = [];
        for (const [i, item] of items.entries()) {
          try {
            const input = readRenderInput({ format: body.format, scale: body.scale, ...(item as Record<string, unknown>) });
            const out = await render(input);
            results.push({ index: i, ok: true, type: input.type, text: input.text, mimeType: out.mimeType, data: out.svg ?? out.png!.toString("base64") });
          } catch (err) {
            results.push({ index: i, ok: false, error: err instanceof Error ? err.message : "Invalid item" });
          }
        }
        return { results };
      },
    },
    {
      method: "POST",
      path: "/validate",
      summary: "Validate a barcode's check digit and detect its type",
      body: { code: "5901234123457" },
      response: { code: "5901234123457", type: "ean13", valid: true, checkDigit: { expected: 7, actual: 7 } },
      async handler(ctx) {
        return validateCode(reqStr(await ctx.json(), "code", { max: 500 }));
      },
    },
    {
      method: "POST",
      path: "/ean13",
      summary: "Create a valid EAN-13 number",
      description: "Random, or derived deterministically from a seed such as your SKU. For retail sale, register real GS1 numbers.",
      body: { seed: "SKU-001", count: 1 },
      async handler(ctx) {
        const body = await ctx.json();
        const seed = str(body, "seed", { max: 200 });
        const count = num(body, "count", { min: 1, max: 100, int: true }) ?? 1;
        const codes = seed ? [generateEan13(seed)] : Array.from({ length: count }, () => generateEan13());
        return { codes };
      },
    },
    {
      method: "GET",
      path: "/lookup/:code",
      summary: "Find the product that has this barcode or SKU",
      async handler(ctx) {
        return mapProduct(await findProduct(ctx, ctx.params.code));
      },
    },
  ],
};
