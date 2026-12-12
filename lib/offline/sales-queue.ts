"use client";

import type { RecordSaleInput } from "@/lib/actions/sales";
import type { ProductPickerRow } from "@/lib/actions/products";

// Sales made while the network is down wait here, on this device, until
// OfflineSalesBar sends them. Each keeps the id the till gave it, so a
// resend is harmless (the server treats the same id as the same sale).
// Entries are tied to the user who made them: if someone else signs in on
// this browser, their session never sends another person's sales.

export interface QueuedSale {
  id: string;
  userId: string;
  input: RecordSaleInput;
  total: number;
  label: string;
  createdAt: string;
  status: "waiting" | "failed";
  error?: string;
}

export const QUEUE_KEY = "inv_offline_sales_v1";
const CATALOG_KEY = "inv_offline_catalog_v1";
export const QUEUE_EVENT = "inv-offline-queue";

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeQueue(list: QueuedSale[]) {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(list));
  window.dispatchEvent(new Event(QUEUE_EVENT));
}

export function allQueued(): QueuedSale[] {
  return read<QueuedSale[]>(QUEUE_KEY, []);
}

export function queuedFor(userId: string): QueuedSale[] {
  return allQueued().filter((q) => q.userId === userId);
}

export function enqueueSale(entry: Omit<QueuedSale, "status" | "createdAt">) {
  const list = allQueued().filter((q) => q.id !== entry.id);
  list.push({ ...entry, status: "waiting", createdAt: new Date().toISOString() });
  writeQueue(list);
}

export function removeQueued(id: string) {
  writeQueue(allQueued().filter((q) => q.id !== id));
}

export function updateQueued(id: string, patch: Partial<QueuedSale>) {
  writeQueue(allQueued().map((q) => (q.id === id ? { ...q, ...patch } : q)));
}

// A random id for the sale, made on the device (works without network).
export function newSaleId(): string {
  const c = globalThis.crypto as Crypto;
  if (typeof c.randomUUID === "function") return c.randomUUID();
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// True when a failed call never got an answer from the server (no network,
// server unreachable), as opposed to the server saying no.
export function isNetworkError(err: unknown): boolean {
  if (typeof navigator !== "undefined" && !navigator.onLine) return true;
  if (err instanceof TypeError) return true;
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /failed to fetch|network|load failed|fetch failed|unexpected response|connection/i.test(msg);
}

// ---- Product list kept for offline search -------------------------------

interface CatalogCache {
  userId: string;
  savedAt: string;
  rows: ProductPickerRow[];
}

export function saveCatalog(userId: string, rows: ProductPickerRow[]) {
  try {
    localStorage.setItem(CATALOG_KEY, JSON.stringify({ userId, savedAt: new Date().toISOString(), rows } satisfies CatalogCache));
  } catch {
    // Storage full: offline search just won't have the list. Never block a sale.
  }
}

export function loadCatalog(userId: string): ProductPickerRow[] {
  const c = read<CatalogCache | null>(CATALOG_KEY, null);
  return c && c.userId === userId ? c.rows : [];
}

// Take sold quantities off the saved list, so the till shows sensible stock
// while it's offline. The real figures come back at the next online load.
export function reduceCatalogStock(userId: string, items: { productId: string; qty: number }[]) {
  const c = read<CatalogCache | null>(CATALOG_KEY, null);
  if (!c || c.userId !== userId) return;
  const sold = new Map(items.map((i) => [i.productId, i.qty]));
  saveCatalog(
    userId,
    c.rows.map((r) => (sold.has(r.id) ? { ...r, qty: r.qty - (sold.get(r.id) ?? 0) } : r)),
  );
}

export function searchCatalog(rows: ProductPickerRow[], query: string, limit = 8): ProductPickerRow[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const words = q.split(/\s+/);
  return rows
    .filter((r) => {
      const hay = `${r.name} ${r.sku} ${r.barcode ?? ""}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .slice(0, limit);
}

export function findInCatalog(rows: ProductPickerRow[], code: string): ProductPickerRow | null {
  const c = code.trim().toLowerCase();
  if (!c) return null;
  return rows.find((r) => (r.barcode ?? "").toLowerCase() === c || r.sku.toLowerCase() === c) ?? null;
}
