/**
 * SafeZone: passwords, payment cards and identity documents behind the PIN.
 * The rules are `docs/design/safezone/SECURITY.md`; read it first.
 *
 * Every call to `Api::V1::SafezoneApp::*` (read 2026-11-13, multi_magic
 * `safezone-hardening`). Request bodies use the server's field names.
 *
 * ── ASSUME NOTHING FROM THE SERVER ────────────────────────────────────────
 * The deployed server sends every secret in plaintext in every list. The
 * `?masked=1` view (PR #19) is asked for, and the rows are STILL rebuilt here
 * from the non-secret fields only (`stripSecrets`), so an old server, a
 * rollback, or a new secret field nobody told us about cannot reach the query
 * cache. A card's or document's last four is computed here when the server
 * did not send it, and the plaintext goes no further than this function.
 *
 * ── THE PIN AND THE TOKEN ─────────────────────────────────────────────────
 * The PIN is an argument to `unlock` and nothing else: it goes in the POST
 * body (the http logger prints method, path and status only), and only the
 * token comes back. The token is an argument to every other call; this file
 * keeps no copy of either. A `403 safezone_pin_locked` from ANY call runs the
 * registered lock handler, because the server is the authority on whether
 * the vault is open.
 */
import { isAxiosError } from "axios";
import { http } from "./http";
import { arr, id, obj, optStr } from "./parse";

const BASE = "/api/v1/safezone_app";
const HEADER = "X-Safezone-Unlock";

export type SafeZoneKind = "passwords" | "payment_cards" | "identities";
export const SAFEZONE_KINDS: readonly SafeZoneKind[] = ["passwords", "payment_cards", "identities"];

export const SECRET_FIELDS: Record<SafeZoneKind, readonly string[]> = {
  passwords: ["password"],
  // The bank details' secrets (web PR #41, 2026-12-15): the card PIN and the
  // online-banking login. The IBAN is shown on the item as the web shows it,
  // but never reaches a list row: `stripSecrets` keeps its last four only.
  payment_cards: ["card_number", "cvv", "code", "pin", "online_banking_id", "online_banking_password"],
  identities: ["document_number"],
};

/** The JSON root of each list, and the body key of a write. */
const ROOT: Record<SafeZoneKind, string> = {
  passwords: "passwords",
  payment_cards: "payment_cards",
  identities: "identities",
};

export interface PasswordRow {
  kind: "passwords";
  id: number;
  title: string | null;
  username: string | null;
  email: string | null;
  link: string | null;
  /** The server's `password_weak` (masked view); `null` when it did not say. */
  weak: boolean | null;
  /**
   * How strong, as the web's badge says it: `password_strength` (multi-magic-83, 26ce8e01). An older
   * server sends only `password_weak`: true reads as "weak", anything else as unknown (no badge).
   */
  strength: PasswordStrength | null;
  updatedAt: string | null;
}

export const PASSWORD_STRENGTHS = ["weak", "fair", "strong"] as const;
export type PasswordStrength = (typeof PASSWORD_STRENGTHS)[number];
export interface CardRow {
  kind: "payment_cards";
  id: number;
  name: string | null;
  cardType: string | null;
  expiry: string | null;
  last4: string | null;
  /** The IBAN's last four (the masked view's `iban_last4`), for the row's quick copy. */
  ibanLast4: string | null;
  updatedAt: string | null;
}
export interface IdentityRow {
  kind: "identities";
  id: number;
  type: string | null;
  last4: string | null;
  issuedAt: string | null;
  expiresAt: string | null;
  updatedAt: string | null;
}
export type SafeZoneRow = PasswordRow | CardRow | IdentityRow;

export interface SafeZonePage {
  rows: SafeZoneRow[];
  page: number;
  pages: number;
}

export interface SecretField {
  /** The server's field name; the screen translates it (`safezone.field.<key>`). */
  key: string;
  value: string;
  secret: boolean;
  /** A web address the screen may open. */
  link?: boolean;
  /** Where the item shows it: a card's « Bank details », or its « + » rows. */
  section?: "bank" | "custom";
  /** A « + » row's own label, typed by the person (its key is `custom-<i>`). */
  label?: string;
}

/** A card's « + Add a field » row, as the server stores it (`custom_fields`). */
export interface CustomField {
  label: string;
  value: string;
  secret: boolean;
}

/** A create/update body: `{ payment_card: { …, custom_fields: [...] } }`. */
export type SafeZonePayload = Record<string, Record<string, string | CustomField[]>>;
export interface SafeZoneItem {
  kind: SafeZoneKind;
  id: number;
  title: string;
  fields: SecretField[];
  /** The server's `updated_at`, for "Updated …" on the item. */
  updatedAt?: string | null;
}

/** One entry of the password health report: which item, never its value. */
export interface HealthEntry {
  id: number;
  title: string | null;
}
/**
 * `GET /passwords/health` (`SafezoneApp::PasswordHealthService`): weak (under
 * 8 characters) and reused passwords, by id and title. It holds no secret
 * value, but "these two share a password" is a fact about the secrets, so the
 * screen keeps it in its own state, out of the query cache, like an item.
 */
export interface HealthReport {
  total: number;
  weakCount: number;
  reusedCount: number;
  weak: HealthEntry[];
  reused: { count: number; entries: HealthEntry[] }[];
}

export interface PinStatus {
  enabled: boolean;
  lockedOut: boolean;
  lockedUntil: string | null;
  attemptsLeft: number;
}

export interface UnlockGrant {
  token: string;
  expiresIn: number;
}

// ── cache keys ───────────────────────────────────────────────────────────

/**
 * SafeZone's React Query keys (`docs/DATA_LAYER.md`; the other apps' are in
 * `src/api/keys.ts`, on main). The STRIPPED lists and the PIN status only.
 * An item's detail NEVER has a key: React Query caches the RAW response
 * BEFORE `select`, so even a `select` that strips the secrets would leave
 * them in the cache (SECURITY.md §8). Lists sit under their own prefix so a
 * lock can drop them without dropping the PIN status.
 */
export const safezoneKeys = {
  all: ["safezone"] as const,
  pin: () => ["safezone", "pin"] as const,
  lists: () => ["safezone", "list"] as const,
  list: <K extends SafeZoneKind, S extends string>(kind: K, search: S) => ["safezone", "list", kind, search] as const,
};

// ── refusals ─────────────────────────────────────────────────────────────

export type SafeZoneErrorKind =
  | "locked"
  | "wrongPin"
  | "lockedOut"
  | "notEnabled"
  | "rateLimited"
  | "invalidPassword"
  | "pinMismatch"
  | "invalidFormat"
  | "invalidCode"
  /** A 422 on create/update: the server's messages per field (Rails errors). */
  | "invalid";

export class SafeZoneError extends Error {
  readonly kind: SafeZoneErrorKind;
  readonly attemptsLeft: number | null;
  readonly lockedUntil: string | null;
  readonly fields: Record<string, string[]>;

  constructor(kind: SafeZoneErrorKind, extra: { attemptsLeft?: number | null; lockedUntil?: string | null; fields?: Record<string, string[]> } = {}) {
    super(`safezone: ${kind}`);
    this.name = "SafeZoneError";
    this.kind = kind;
    this.attemptsLeft = extra.attemptsLeft ?? null;
    this.lockedUntil = extra.lockedUntil ?? null;
    this.fields = extra.fields ?? {};
  }
}

let onLocked: (() => void) | null = null;

/** The lock store registers itself here (one way: this file imports no store). */
export function setSafezoneLockedHandler(fn: (() => void) | null): void {
  onLocked = fn;
}

const CODES: Record<string, SafeZoneErrorKind> = {
  safezone_pin_locked: "locked",
  wrong_pin: "wrongPin",
  pin_locked_out: "lockedOut",
  pin_not_enabled: "notEnabled",
  invalid_password: "invalidPassword",
  pin_mismatch: "pinMismatch",
  invalid_pin_format: "invalidFormat",
  invalid_code: "invalidCode",
};

/** A server refusal as a `SafeZoneError`; anything else is rethrown as it is. */
function refusal(error: unknown): unknown {
  if (!isAxiosError(error) || !error.response) return error;
  const { status, data } = error.response;
  if (status === 429) return new SafeZoneError("rateLimited");
  const body = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>;
  if (status === 422 && typeof body.error !== "string") {
    const fields: Record<string, string[]> = {};
    for (const [key, value] of Object.entries(body)) {
      if (Array.isArray(value)) fields[key] = value.filter((m): m is string => typeof m === "string");
    }
    return new SafeZoneError("invalid", { fields });
  }
  const kind = typeof body.error === "string" ? CODES[body.error] : undefined;
  if (!kind) return error;
  if (kind === "locked") onLocked?.();
  return new SafeZoneError(kind, {
    attemptsLeft: typeof body.attempts_left === "number" ? body.attempts_left : null,
    lockedUntil: typeof body.locked_until === "string" ? body.locked_until : null,
  });
}

async function call<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw refusal(error);
  }
}

const withToken = (token: string) => ({ headers: { [HEADER]: token } });

// ── masking ──────────────────────────────────────────────────────────────

/** The last four characters of a secret's digits/letters, or null when the
 *  secret is too short for four to be a hint rather than the whole thing. */
export function last4(secret: unknown): string | null {
  const plain = typeof secret === "string" ? secret.replace(/[\s-]/g, "") : "";
  return plain.length >= 6 ? plain.slice(-4) : null;
}

const optBool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);

/**
 * A list row rebuilt from its NON-secret fields. Never spreads the server's
 * object: a field is in the row only because it is named here.
 */
export function stripSecrets(kind: SafeZoneKind, raw: unknown): SafeZoneRow {
  const r = obj(raw, `${kind} row`);
  const rowId = id(r.id, `${kind}.id`);
  const updatedAt = optStr(r.updated_at);
  if (kind === "passwords") {
    return {
      kind, id: rowId, title: optStr(r.title), username: optStr(r.username), email: optStr(r.email),
      link: optStr(r.link), weak: optBool(r.password_weak), updatedAt,
      strength: (PASSWORD_STRENGTHS as readonly string[]).includes(String(r.password_strength)) ? (r.password_strength as PasswordStrength) : r.password_weak === true ? "weak" : null,
    };
  }
  if (kind === "payment_cards") {
    return {
      kind, id: rowId, name: optStr(r.name), cardType: optStr(r.card_type), expiry: optStr(r.expiry_date),
      last4: optStr(r.card_last4) ?? last4(r.card_number),
      ibanLast4: optStr(r.iban_last4) ?? last4(r.iban), updatedAt,
    };
  }
  return {
    kind, id: rowId, type: optStr(r.type), last4: optStr(r.document_last4) ?? last4(r.document_number),
    issuedAt: optStr(r.issued_at), expiresAt: optStr(r.expires_at), updatedAt,
  };
}

// ── the item ─────────────────────────────────────────────────────────────

/** Display order per kind; `title` is the heading, not a row. */
const ITEM_FIELDS: Record<SafeZoneKind, readonly string[]> = {
  passwords: ["username", "email", "password", "link", "note"],
  payment_cards: [
    "card_type", "card_number", "expiry_date", "cvv", "code",
    "account_holder", "bank_name", "iban", "bic", "pin", "online_banking_id", "online_banking_password", "bank_phone",
    "custom_fields", "note",
  ],
  identities: ["type", "document_number", "issued_at", "expires_at", "note"],
};
const TITLE: Record<SafeZoneKind, string> = { passwords: "title", payment_cards: "name", identities: "type" };

function toItem(kind: SafeZoneKind, raw: unknown): SafeZoneItem {
  const r = obj(raw, kind);
  const secrets = SECRET_FIELDS[kind];
  const fields: SecretField[] = [];
  for (const key of ITEM_FIELDS[kind]) {
    if (key === "custom_fields") {
      fields.push(...customFieldsOf(r.custom_fields));
      continue;
    }
    const value = r[key];
    const text = typeof value === "number" ? String(value) : optStr(value);
    if (!text || !text.trim()) continue;
    const field: SecretField = { key, value: text, secret: secrets.includes(key) };
    if (key === "link") field.link = true;
    if (BANK_FIELDS.has(key)) field.section = "bank";
    fields.push(field);
  }
  return { kind, id: id(r.id, `${kind}.id`), title: optStr(r[TITLE[kind]]) ?? "", fields, updatedAt: optStr(r.updated_at) };
}

const BANK_FIELDS = new Set(["account_holder", "bank_name", "iban", "bic", "pin", "online_banking_id", "online_banking_password", "bank_phone"]);

/**
 * A card's « + » rows as item fields, keyed by position (`custom-0`, …) so a
 * Reveal or a Copy can find the same row in the record fetched again. A row
 * with neither label nor value is dropped, as the server does.
 */
function customFieldsOf(raw: unknown): SecretField[] {
  if (!Array.isArray(raw)) return [];
  const out: SecretField[] = [];
  raw.forEach((row: unknown) => {
    if (typeof row !== "object" || row === null) return;
    const o = row as Record<string, unknown>;
    const label = optStr(o.label)?.trim() ?? "";
    const value = optStr(o.value) ?? "";
    if (!label && !value.trim()) return;
    out.push({ key: `custom-${out.length}`, label, value, secret: o.secret === true, section: "custom" });
  });
  return out;
}

/** Rebuilt from named fields only, as `stripSecrets`: a value never passes. */
function healthOf(raw: unknown): HealthReport {
  const r = obj(raw, "health");
  const num = (v: unknown) => (typeof v === "number" ? v : 0);
  const entry = (e: unknown): HealthEntry => {
    const o = obj(e, "health entry");
    return { id: id(o.id, "health.id"), title: optStr(o.title) };
  };
  const weak = arr(r.weak ?? [], "health.weak").map(entry);
  const reused = arr(r.reused ?? [], "health.reused").map((g) => {
    const o = obj(g, "health group");
    const entries = arr(o.entries ?? [], "health.entries").map(entry);
    return { count: typeof o.count === "number" ? o.count : entries.length, entries };
  });
  return { total: num(r.total), weakCount: num(r.weak_count ?? weak.length), reusedCount: num(r.reused_count), weak, reused };
}

// ── the calls ────────────────────────────────────────────────────────────

function pinStatusOf(raw: unknown): PinStatus {
  const r = obj(raw, "pin");
  return {
    enabled: r.enabled === true,
    lockedOut: r.locked_out === true,
    lockedUntil: optStr(r.locked_until),
    attemptsLeft: typeof r.attempts_left === "number" ? r.attempts_left : 0,
  };
}

function grantOf(raw: unknown): UnlockGrant {
  const r = obj(raw, "unlock");
  const token = optStr(r.unlock_token);
  if (!token) throw new SafeZoneError("locked");
  return { token, expiresIn: typeof r.expires_in === "number" ? r.expires_in : 120 };
}

export const safezoneApi = {
  /** Booleans and lockout facts only; never needs the token. */
  pinStatus: () => call(async () => pinStatusOf((await http.get(`${BASE}/pin`)).data)),

  unlock: (pin: string) => call(async () => grantOf((await http.post(`${BASE}/pin/unlock`, { pin })).data)),

  refresh: (token: string) => call(async () => grantOf((await http.post(`${BASE}/pin/refresh`, {}, withToken(token))).data)),

  enable: (input: { currentPassword: string; pin: string; pinConfirmation: string }) =>
    call(async () =>
      pinStatusOf(
        (
          await http.post(`${BASE}/pin/enable`, {
            current_password: input.currentPassword,
            pin: input.pin,
            pin_confirmation: input.pinConfirmation,
          })
        ).data,
      ),
    ),

  /** Turn the PIN off (the account password); the server sends the new status. */
  disable: (currentPassword: string) =>
    call(async () => pinStatusOf((await http.delete(`${BASE}/pin/disable`, { data: { current_password: currentPassword } })).data)),

  /** Change step 1: the account password; the server emails a 6-digit code (5 asks / 15 min). */
  requestChange: (currentPassword: string) =>
    call(async () => {
      await http.post(`${BASE}/pin/request_change`, { current_password: currentPassword });
    }),

  /** Change step 2: the emailed code and the new PIN twice. Every unlock token dies with the old PIN. */
  confirmChange: (input: { code: string; pin: string; pinConfirmation: string }) =>
    call(async () =>
      pinStatusOf(
        (await http.post(`${BASE}/pin/confirm_change`, { code: input.code, pin: input.pin, pin_confirmation: input.pinConfirmation })).data,
      ),
    ),

  list: (kind: SafeZoneKind, opts: { token: string; page?: number; search?: string }) =>
    call(async (): Promise<SafeZonePage> => {
      const page = opts.page ?? 1;
      const params: Record<string, string | number> = { masked: 1, page };
      if (opts.search?.trim()) params.search = opts.search.trim();
      const body = obj((await http.get(`${BASE}/${kind}`, { params, ...withToken(opts.token) })).data, kind);
      const rows = arr(body[ROOT[kind]], ROOT[kind]).map((raw) => stripSecrets(kind, raw));
      const meta = (body.meta ?? {}) as { pagy?: { pages?: unknown } };
      const pages = typeof meta.pagy?.pages === "number" ? meta.pagy.pages : 1;
      return { rows, page, pages };
    }),

  /** The password health report (the web's Security tab). */
  health: (token: string) => call(async () => healthOf((await http.get(`${BASE}/passwords/health`, withToken(token))).data)),

  /** The full record, secrets included: for the item screen's memory only. */
  show: (kind: SafeZoneKind, itemId: number, token: string) =>
    call(async () => toItem(kind, (await http.get(`${BASE}/${kind}/${itemId}`, withToken(token))).data)),

  /** Add an item, as the web's drawer does (POST, under the server's root key). */
  create: (kind: SafeZoneKind, payload: SafeZonePayload, token: string) =>
    call(async () => toItem(kind, (await http.post(`${BASE}/${kind}`, payload, withToken(token))).data)),

  /** Save an edited item (PUT, as the web). */
  update: (kind: SafeZoneKind, itemId: number, payload: SafeZonePayload, token: string) =>
    call(async () => toItem(kind, (await http.put(`${BASE}/${kind}/${itemId}`, payload, withToken(token))).data)),

  /** A hard delete: the server keeps no trash. */
  remove: (kind: SafeZoneKind, itemId: number, token: string) =>
    call(async () => {
      await http.delete(`${BASE}/${kind}/${itemId}`, withToken(token));
    }),
};
