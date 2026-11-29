/**
 * THE NUMBERS IN A PHONE CELL — what a Tables phone value can call or write
 * to on WhatsApp.
 *
 * A cell is free text, and real ones hold more than one number
 * ("0791234567 / 0701234567", one per line, "… or …") and local numbers with
 * their trunk 0. Stripping every non-digit glued two numbers into one and
 * kept the 0, so WhatsApp answered "isn't on WhatsApp" (Hatiwal Sellers
 * table, 2026-11-29). Here a cell is split into numbers first, then each is
 * normalised to E.164 by the Contacts rules (`screens/contacts/phone.ts`).
 *
 * The web has the same parser (`multi_magic/app/javascript/lib/phoneNumbers.ts`);
 * change both or neither.
 */
import { whatsappNumber, type CountryCode } from "@/screens/contacts/phone";

/** The country a number with no country code is read in: Afghanistan, +93. */
export const DEFAULT_PHONE_COUNTRY: CountryCode = "AF";

export interface ParsedPhone {
  /** The number as written in the cell, trimmed: what a chooser shows. */
  raw: string;
  /** "+93791234567". */
  e164: string;
}

/** Between two numbers: "/", ",", ";", "|", a new line, "or" / "ou". */
const SEPARATORS = /\s*(?:[/,;|\n\r]|\bor\b|\bou\b)\s*/i;
/** " - " can join two full numbers, or sit inside one ("079 - 123 - 4567"). */
const SPACED_DASH = /\s+[-–—]\s+/;

function one(raw: string, country: CountryCode): ParsedPhone | null {
  const digits = whatsappNumber(raw, { defaultCountry: country });
  return digits ? { raw: raw.trim(), e164: `+${digits}` } : null;
}

export function parsePhoneNumbers(text: string | null | undefined, country: CountryCode = DEFAULT_PHONE_COUNTRY): ParsedPhone[] {
  const out: ParsedPhone[] = [];
  for (const part of (text ?? "").split(SEPARATORS)) {
    if (!/\d/.test(part)) continue;
    const pieces = part.split(SPACED_DASH);
    const asPieces = pieces.length > 1 ? pieces.map((p) => one(p, country)) : [];
    const found = asPieces.length && asPieces.every(Boolean) ? (asPieces as ParsedPhone[]) : [one(part, country)];
    for (const p of found) if (p && !out.some((o) => o.e164 === p.e164)) out.push(p);
  }
  return out;
}

/** wa.me takes the international digits, no "+". */
export function whatsappLink(phone: ParsedPhone): string {
  return `https://wa.me/${phone.e164.slice(1)}`;
}

export function telLink(phone: ParsedPhone): string {
  return `tel:${phone.e164}`;
}
