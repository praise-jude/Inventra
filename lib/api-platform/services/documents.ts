import "server-only";
import { notFound, validationError, type ApiContext, type ServiceModule } from "@/lib/api-platform/types";
import { arr, isUuid, num, obj, oneOf, pagination, reqNum, reqStr, round2, str, stringArray } from "@/lib/api-platform/validate";
import { assertQuota, putObject, readUpload, removeObjects, signedUrl, type IncomingFile } from "@/lib/api-platform/files";

const COLUMNS = "id, document_id, name, folder, mime_type, size_bytes, storage_path, tags, metadata, version, checksum, created_at";

function normalizeFolder(raw: string | undefined) {
  const f = `/${(raw ?? "/").trim().replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/|\/$/g, "")}`;
  if (f.includes("..") || f.length > 200) throw validationError("'folder' must be a path like /invoices/2026 without '..'.");
  return f;
}

function parseTags(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map(String).map((t) => t.trim().toLowerCase().slice(0, 40)).filter(Boolean).slice(0, 30);
  } catch {
    /* comma-separated */
  }
  return raw.split(",").map((t) => t.trim().toLowerCase().slice(0, 40)).filter(Boolean).slice(0, 30);
}

function parseMeta(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && JSON.stringify(parsed).length <= 8000) return parsed;
  } catch {
    /* fall through */
  }
  throw validationError("'metadata' must be a JSON object up to 8 KB.");
}

function mapDoc(d: Record<string, any>) {
  return {
    id: d.document_id ?? d.id,
    versionId: d.id,
    name: d.name,
    folder: d.folder,
    contentType: d.mime_type,
    size: Number(d.size_bytes),
    tags: d.tags ?? [],
    metadata: d.metadata ?? {},
    version: d.version,
    checksum: d.checksum,
    createdAt: d.created_at,
  };
}

// The latest version of a document is the non-deleted row with the highest
// version for its document_id (the first upload's own id).
async function latest(ctx: ApiContext, id: string) {
  if (!isUuid(id)) throw notFound("Document");
  const { data } = await ctx.admin
    .from("api_files")
    .select(COLUMNS)
    .eq("org_id", ctx.orgId)
    .eq("environment", ctx.environment)
    .eq("kind", "document")
    .eq("document_id", id)
    .is("deleted_at", null)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) throw notFound("Document");
  return data as Record<string, any>;
}

async function store(ctx: ApiContext, file: IncomingFile, meta: { name: string; folder: string; tags: string[]; metadata: Record<string, unknown> }, documentId?: string, version = 1) {
  await assertQuota(ctx, file.bytes.byteLength);
  const stored = await putObject(ctx, "document", file);
  const id = documentId ? undefined : crypto.randomUUID();
  const { data, error } = await ctx.admin
    .from("api_files")
    .insert({
      ...(id ? { id } : {}),
      org_id: ctx.orgId,
      environment: ctx.environment,
      kind: "document",
      document_id: documentId ?? id,
      name: meta.name,
      folder: meta.folder,
      mime_type: file.mimeType,
      size_bytes: file.bytes.byteLength,
      storage_path: stored.path,
      tags: meta.tags,
      metadata: meta.metadata,
      version,
      checksum: stored.checksum,
    })
    .select(COLUMNS)
    .single();
  if (error) {
    await removeObjects(ctx, [stored.path]);
    throw error;
  }
  return mapDoc(data);
}

// ---- PDF generation (invoice / receipt) ----
interface PdfLine {
  description: string;
  quantity: number;
  unitPrice: number;
}

async function renderPdf(template: "invoice" | "receipt", data: Record<string, unknown>): Promise<Uint8Array> {
  const { default: jsPDF } = await import("jspdf");
  const { default: autoTable } = await import("jspdf-autotable");
  const business = obj(data, "business", { required: true });
  const customer = obj(data, "customer");
  const currency = (str(data, "currency", { max: 3 }) ?? "NGN").toUpperCase();
  const symbol = currency === "NGN" ? "N" : `${currency} `;
  const money = (n: number) => `${symbol}${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const items: PdfLine[] = arr<Record<string, unknown>>(data, "items", { required: true, min: 1, max: 200 }).map((it) => ({
    description: reqStr(it, "description", { max: 300 }),
    quantity: num(it, "quantity", { min: 0 }) ?? 1,
    unitPrice: reqNum(it, "unitPrice", { min: 0 }),
  }));
  const subtotal = items.reduce((s, i) => s + i.quantity * i.unitPrice, 0);
  const discount = num(data, "discount", { min: 0 }) ?? 0;
  const taxRate = num(data, "taxRate", { min: 0, max: 100 }) ?? 0;
  const tax = round2(((subtotal - discount) * taxRate) / 100);
  const total = round2(subtotal - discount + tax);
  const number = str(data, "number", { max: 60 }) ?? `${template === "invoice" ? "INV" : "RCT"}-${Date.now().toString().slice(-8)}`;
  const issued = str(data, "date", { max: 10 }) ?? new Date().toISOString().slice(0, 10);

  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const accent: [number, number, number] = [37, 99, 235];
  doc.setFont("helvetica", "bold");
  doc.setFontSize(20);
  doc.text(String(business.name ?? "Business"), 40, 56);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const bizLines = [business.address, business.phone, business.email, business.taxId ? `TIN: ${business.taxId}` : null].filter(Boolean).map(String);
  doc.text(bizLines, 40, 74);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(22);
  doc.setTextColor(...accent);
  doc.text(template.toUpperCase(), 555, 56, { align: "right" });
  doc.setTextColor(0, 0, 0);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const metaLines = [`No: ${number}`, `Date: ${issued}`];
  const due = str(data, "dueDate", { max: 10 });
  if (template === "invoice" && due) metaLines.push(`Due: ${due}`);
  doc.text(metaLines, 555, 74, { align: "right" });

  let y = 140;
  if (Object.keys(customer).length) {
    doc.setFont("helvetica", "bold");
    doc.text(template === "invoice" ? "Bill to" : "Received from", 40, y);
    doc.setFont("helvetica", "normal");
    doc.text([customer.name, customer.address, customer.phone, customer.email].filter(Boolean).map(String), 40, y + 14);
    y += 70;
  }

  autoTable(doc, {
    startY: y,
    head: [["Description", "Qty", "Unit price", "Amount"]],
    body: items.map((i) => [i.description, String(i.quantity), money(i.unitPrice), money(i.quantity * i.unitPrice)]),
    styles: { fontSize: 9.5, cellPadding: 6 },
    headStyles: { fillColor: accent },
    columnStyles: { 1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "right" } },
    margin: { left: 40, right: 40 },
  });
  const tableEnd = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
  const rows: [string, string][] = [["Subtotal", money(subtotal)]];
  if (discount) rows.push(["Discount", `-${money(discount)}`]);
  if (taxRate) rows.push([`VAT (${taxRate}%)`, money(tax)]);
  rows.push([template === "invoice" ? "Amount due" : "Amount paid", money(total)]);
  let ty = tableEnd + 24;
  for (const [label, value] of rows) {
    const last = label === rows[rows.length - 1][0];
    doc.setFont("helvetica", last ? "bold" : "normal");
    doc.setFontSize(last ? 12 : 10);
    doc.text(label, 400, ty);
    doc.text(value, 555, ty, { align: "right" });
    ty += last ? 20 : 16;
  }
  const notes = str(data, "notes", { max: 2000 });
  const payment = str(data, "paymentInstructions", { max: 1000 });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  let ny = ty + 20;
  if (payment) {
    doc.setFont("helvetica", "bold");
    doc.text("Payment details", 40, ny);
    doc.setFont("helvetica", "normal");
    const lines = doc.splitTextToSize(payment, 515);
    doc.text(lines, 40, ny + 13);
    ny += 13 + lines.length * 11 + 10;
  }
  if (notes) doc.text(doc.splitTextToSize(notes, 515), 40, ny);
  doc.setFontSize(8);
  doc.setTextColor(140, 140, 140);
  doc.text("Generated with Inventra", 297, 815, { align: "center" });
  return new Uint8Array(doc.output("arraybuffer"));
}

export const documentsService: ServiceModule = {
  key: "documents",
  routes: [
    {
      method: "POST",
      path: "/",
      summary: "Create (upload) a document",
      description: "multipart/form-data with 'file' plus optional name, folder, tags (comma-separated or JSON array) and metadata (JSON); or JSON with contentBase64. Max 50 MB.",
      body: { name: "Supplier contract.pdf", folder: "/contracts/2026", tags: ["supplier", "signed"], metadata: { supplierId: "sup_12" }, mimeType: "application/pdf", contentBase64: "JVBERi0xLjcK…" },
      async handler(ctx) {
        const file = await readUpload(ctx);
        return store(ctx, file, {
          name: file.fields.name || file.name,
          folder: normalizeFolder(file.fields.folder),
          tags: parseTags(file.fields.tags),
          metadata: parseMeta(file.fields.metadata),
        });
      },
    },
    {
      method: "GET",
      path: "/",
      summary: "List documents",
      query: { folder: "Exact folder, e.g. /invoices", tag: "Has this tag", search: "Name contains", limit: "1–100", offset: "0+" },
      async handler(ctx) {
        const { limit, offset } = pagination(ctx.query);
        // Latest version per document: rows whose id equals the document_id
        // are originals; we list originals and join their newest version.
        let q = ctx.admin
          .from("api_files")
          .select("document_id", { count: "exact" })
          .eq("org_id", ctx.orgId)
          .eq("environment", ctx.environment)
          .eq("kind", "document")
          .eq("version", 1)
          .is("deleted_at", null)
          .order("created_at", { ascending: false })
          .range(offset, offset + limit - 1);
        const folder = ctx.query.get("folder");
        if (folder) q = q.eq("folder", normalizeFolder(folder));
        const tag = ctx.query.get("tag");
        if (tag) q = q.contains("tags", [tag.toLowerCase()]);
        const search = ctx.query.get("search")?.replace(/[%_\\]/g, " ").trim();
        if (search) q = q.ilike("name", `%${search}%`);
        const { data, error, count } = await q;
        if (error) throw error;
        const ids = (data ?? []).map((d) => d.document_id);
        const { data: versions } = ids.length
          ? await ctx.admin.from("api_files").select(COLUMNS).in("document_id", ids).is("deleted_at", null).order("version", { ascending: false })
          : { data: [] };
        const newest = new Map<string, Record<string, any>>();
        for (const v of versions ?? []) if (!newest.has(v.document_id)) newest.set(v.document_id, v);
        return { items: ids.map((id) => newest.get(id)).filter(Boolean).map((d) => mapDoc(d!)), pagination: { limit, offset, total: count ?? 0 } };
      },
    },
    {
      method: "GET",
      path: "/:id",
      summary: "Get a document and a download link",
      query: { version: "A specific version number (default latest)", expiresIn: "Link lifetime in seconds (60–604800)" },
      async handler(ctx) {
        const v = Number(ctx.query.get("version"));
        let doc: Record<string, any>;
        if (v) {
          const { data } = await ctx.admin.from("api_files").select(COLUMNS).eq("org_id", ctx.orgId).eq("environment", ctx.environment).eq("document_id", ctx.params.id).eq("version", v).is("deleted_at", null).maybeSingle();
          if (!data) throw notFound(`Version ${v}`);
          doc = data;
        } else {
          doc = await latest(ctx, ctx.params.id);
        }
        const expiresIn = Math.min(604_800, Math.max(60, Number(ctx.query.get("expiresIn")) || 3600));
        const link = await signedUrl(ctx, doc.storage_path, doc.name, expiresIn);
        return { ...mapDoc(doc), downloadUrl: link.url, downloadUrlExpiresAt: link.expiresAt };
      },
    },
    {
      method: "PATCH",
      path: "/:id",
      summary: "Rename, move, tag or update a document's metadata",
      body: { name: "Contract (signed).pdf", folder: "/contracts/archive", tags: ["supplier", "archived"] },
      async handler(ctx) {
        const doc = await latest(ctx, ctx.params.id);
        const body = await ctx.json();
        const patch: Record<string, unknown> = {};
        if (body.name !== undefined) patch.name = reqStr(body, "name", { max: 200 }).replace(/[\\/\r\n\0]/g, "_");
        if (body.folder !== undefined) patch.folder = normalizeFolder(str(body, "folder", { max: 200 }));
        if (body.tags !== undefined) patch.tags = stringArray(body, "tags", 30).map((t) => t.toLowerCase().slice(0, 40));
        if (body.metadata !== undefined) patch.metadata = parseMeta(JSON.stringify(obj(body, "metadata")));
        if (Object.keys(patch).length === 0) throw validationError("Send at least one of name, folder, tags or metadata.");
        // Applies to every version so listing/filtering stays consistent.
        const { error } = await ctx.admin.from("api_files").update(patch).eq("org_id", ctx.orgId).eq("document_id", doc.document_id);
        if (error) throw error;
        return mapDoc({ ...doc, ...patch });
      },
    },
    {
      method: "POST",
      path: "/:id/versions",
      summary: "Create (upload) a new version",
      description: "Same upload formats as creating a document. Earlier versions stay downloadable.",
      async handler(ctx) {
        const doc = await latest(ctx, ctx.params.id);
        const file = await readUpload(ctx, { defaultName: doc.name });
        return store(ctx, file, { name: file.fields.name || doc.name, folder: doc.folder, tags: doc.tags, metadata: doc.metadata }, doc.document_id, doc.version + 1);
      },
    },
    {
      method: "GET",
      path: "/:id/versions",
      summary: "List a document's versions",
      async handler(ctx) {
        const doc = await latest(ctx, ctx.params.id);
        const { data, error } = await ctx.admin.from("api_files").select(COLUMNS).eq("document_id", doc.document_id).is("deleted_at", null).order("version", { ascending: false });
        if (error) throw error;
        return (data ?? []).map(mapDoc);
      },
    },
    {
      method: "DELETE",
      path: "/:id",
      summary: "Delete a document and all its versions",
      async handler(ctx) {
        const doc = await latest(ctx, ctx.params.id);
        const { data } = await ctx.admin
          .from("api_files")
          .update({ deleted_at: new Date().toISOString() })
          .eq("org_id", ctx.orgId)
          .eq("document_id", doc.document_id)
          .is("deleted_at", null)
          .select("storage_path");
        await removeObjects(ctx, (data ?? []).map((d) => d.storage_path));
        return { deleted: true, id: doc.document_id, versionsDeleted: data?.length ?? 0 };
      },
    },
    {
      method: "POST",
      path: "/generate",
      summary: "Generate an invoice or receipt PDF",
      description: "Renders a branded A4 PDF from JSON, stores it as a document and returns a download link.",
      body: {
        template: "invoice",
        number: "INV-2026-0042",
        dueDate: "2026-10-30",
        business: { name: "Ada's Fabrics", address: "12 Allen Avenue, Ikeja, Lagos", phone: "0803 123 4567", email: "hello@adasfabrics.ng", taxId: "12345678-0001" },
        customer: { name: "Chinedu Eze", address: "5 Ogui Road, Enugu" },
        items: [{ description: "Ankara fabric (6 yards)", quantity: 2, unitPrice: 18000 }],
        taxRate: 7.5,
        paymentInstructions: "GTBank 0123456789 — Ada's Fabrics Ltd",
        folder: "/invoices",
      },
      async handler(ctx) {
        const body = await ctx.json();
        const template = oneOf(body, "template", ["invoice", "receipt"] as const);
        const bytes = await renderPdf(template, body);
        const number = str(body, "number", { max: 60 });
        const name = `${template === "invoice" ? "Invoice" : "Receipt"}${number ? ` ${number}` : ""}.pdf`;
        const stored = await store(ctx, { bytes, mimeType: "application/pdf", name, fields: {} }, {
          name,
          folder: normalizeFolder(str(body, "folder", { max: 200 }) ?? `/${template}s`),
          tags: [template, ...stringArray(body, "tags", 28).map((t) => t.toLowerCase())],
          metadata: { generated: true, template, number: number ?? null },
        });
        const doc = await latest(ctx, stored.id);
        const link = await signedUrl(ctx, doc.storage_path, name);
        return { ...stored, downloadUrl: link.url, downloadUrlExpiresAt: link.expiresAt };
      },
    },
  ],
};
