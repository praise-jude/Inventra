import { validationError } from "@/lib/api-platform/types";

// Tiny field readers for request bodies/queries — the codebase has no
// schema library on the server, and these keep handler validation to one
// line per field with consistent error messages.

type Obj = Record<string, unknown>;

export function str(body: Obj, field: string, opts: { required?: boolean; max?: number; min?: number } = {}): string | undefined {
  const raw = body[field];
  if (raw === undefined || raw === null || raw === "") {
    if (opts.required) throw validationError(`'${field}' is required.`);
    return undefined;
  }
  if (typeof raw !== "string" && typeof raw !== "number") throw validationError(`'${field}' must be a string.`);
  const value = String(raw).trim();
  if (opts.required && !value) throw validationError(`'${field}' is required.`);
  if (opts.min !== undefined && value.length < opts.min) throw validationError(`'${field}' must be at least ${opts.min} characters.`);
  if (opts.max !== undefined && value.length > opts.max) throw validationError(`'${field}' must be at most ${opts.max} characters.`);
  return value;
}

export function reqStr(body: Obj, field: string, opts: { max?: number; min?: number } = {}): string {
  return str(body, field, { ...opts, required: true })!;
}

export function num(body: Obj, field: string, opts: { required?: boolean; min?: number; max?: number; int?: boolean } = {}): number | undefined {
  const raw = body[field];
  if (raw === undefined || raw === null || raw === "") {
    if (opts.required) throw validationError(`'${field}' is required.`);
    return undefined;
  }
  const value = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(value)) throw validationError(`'${field}' must be a number.`);
  if (opts.int && !Number.isInteger(value)) throw validationError(`'${field}' must be a whole number.`);
  if (opts.min !== undefined && value < opts.min) throw validationError(`'${field}' must be at least ${opts.min}.`);
  if (opts.max !== undefined && value > opts.max) throw validationError(`'${field}' must be at most ${opts.max}.`);
  return value;
}

export function reqNum(body: Obj, field: string, opts: { min?: number; max?: number; int?: boolean } = {}): number {
  return num(body, field, { ...opts, required: true })!;
}

export function bool(body: Obj, field: string, fallback: boolean): boolean {
  const raw = body[field];
  if (raw === undefined || raw === null || raw === "") return fallback;
  if (typeof raw === "boolean") return raw;
  if (raw === "true" || raw === "1") return true;
  if (raw === "false" || raw === "0") return false;
  throw validationError(`'${field}' must be true or false.`);
}

export function oneOf<T extends string>(body: Obj, field: string, allowed: readonly T[], fallback?: T): T {
  const raw = body[field];
  if (raw === undefined || raw === null || raw === "") {
    if (fallback !== undefined) return fallback;
    throw validationError(`'${field}' is required. One of: ${allowed.join(", ")}.`);
  }
  if (!allowed.includes(raw as T)) throw validationError(`'${field}' must be one of: ${allowed.join(", ")}.`);
  return raw as T;
}

export function arr<T = unknown>(body: Obj, field: string, opts: { required?: boolean; max?: number; min?: number } = {}): T[] {
  const raw = body[field];
  if (raw === undefined || raw === null) {
    if (opts.required) throw validationError(`'${field}' is required.`);
    return [];
  }
  if (!Array.isArray(raw)) throw validationError(`'${field}' must be an array.`);
  if (opts.min !== undefined && raw.length < opts.min) throw validationError(`'${field}' needs at least ${opts.min} item(s).`);
  if (opts.max !== undefined && raw.length > opts.max) throw validationError(`'${field}' accepts at most ${opts.max} items.`);
  return raw as T[];
}

export function obj(body: Obj, field: string, opts: { required?: boolean } = {}): Obj {
  const raw = body[field];
  if (raw === undefined || raw === null) {
    if (opts.required) throw validationError(`'${field}' is required.`);
    return {};
  }
  if (typeof raw !== "object" || Array.isArray(raw)) throw validationError(`'${field}' must be an object.`);
  return raw as Obj;
}

export function stringArray(body: Obj, field: string, max = 50): string[] {
  return arr(body, field, { max }).map((v, i) => {
    if (typeof v !== "string") throw validationError(`'${field}[${i}]' must be a string.`);
    return v.trim();
  }).filter(Boolean);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export function email(body: Obj, field: string, opts: { required?: boolean } = {}): string | undefined {
  const value = str(body, field, { ...opts, max: 254 });
  if (value === undefined) return undefined;
  if (!EMAIL_RE.test(value)) throw validationError(`'${field}' must be a valid email address.`);
  return value.toLowerCase();
}

export function isEmail(value: string): boolean {
  return EMAIL_RE.test(value);
}

// Nigerian numbers normalised to 234XXXXXXXXXX (what Termii and Dojah
// expect); other international numbers are passed through digits-only.
export function normalizePhone(raw: string, defaultCountryCode = "234"): string | null {
  const digits = raw.replace(/[^\d+]/g, "").replace(/^\+/, "");
  if (/^0\d{10}$/.test(digits)) return defaultCountryCode + digits.slice(1);
  if (/^234\d{10}$/.test(digits)) return digits;
  if (/^[1-9]\d{7,14}$/.test(digits)) return digits;
  return null;
}

export function phone(body: Obj, field: string, opts: { required?: boolean } = {}): string | undefined {
  const value = str(body, field, { ...opts, max: 20 });
  if (value === undefined) return undefined;
  const normalized = normalizePhone(value);
  if (!normalized) throw validationError(`'${field}' must be a valid phone number, e.g. 08012345678 or 2348012345678.`);
  return normalized;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export function date(value: string | null | undefined, field: string): string | undefined {
  if (!value) return undefined;
  if (!ISO_DATE.test(value) || Number.isNaN(new Date(value).getTime())) {
    throw validationError(`'${field}' must be a date in YYYY-MM-DD format.`);
  }
  return value;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export function pagination(query: URLSearchParams, defaults = { limit: 25, max: 100 }) {
  const limit = Math.min(defaults.max, Math.max(1, Number(query.get("limit")) || defaults.limit));
  const offset = Math.max(0, Number(query.get("offset")) || 0);
  return { limit, offset };
}

// Default reporting window: last 30 days, inclusive of today.
export function dateRange(query: URLSearchParams, defaultDays = 30): { from: string; to: string; fromIso: string; toIso: string } {
  const to = date(query.get("to"), "to") ?? new Date().toISOString().slice(0, 10);
  const from = date(query.get("from"), "from") ?? new Date(new Date(to).getTime() - (defaultDays - 1) * 86_400_000).toISOString().slice(0, 10);
  if (from > to) throw validationError("'from' must be on or before 'to'.");
  const days = (new Date(to).getTime() - new Date(from).getTime()) / 86_400_000;
  if (days > 731) throw validationError("Date range can be at most 2 years.");
  return { from, to, fromIso: `${from}T00:00:00.000Z`, toIso: `${to}T23:59:59.999Z` };
}

export function maskId(value: string, visible = 3): string {
  if (value.length <= visible) return "*".repeat(value.length);
  return "*".repeat(Math.max(0, value.length - visible)) + value.slice(-visible);
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
