/**
 * IBAN and BIC rules for a SafeZone card's bank details (owner, 2026-12-15).
 * The web's `app/javascript/lib/bankDetails.ts` (multi_magic PR #41), which
 * mirrors the server's `SafezoneApp::PaymentCard`: the server is the
 * backstop, this lets the form say "wrong IBAN" before anything is sent.
 */

const IBAN_SHAPE = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/;
const BIC_SHAPE = /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/;

/** The stored and copied form: no spaces (a pasted non-breaking one too), capitals. */
export function normalizeIban(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, "").toUpperCase();
}

/** How it is read and shown: groups of four. */
export function formatIban(value: string | null | undefined): string {
  return normalizeIban(value).replace(/(.{4})(?=.)/g, "$1 ");
}

/**
 * ISO 13616: the first four characters move to the end, letters become
 * numbers (A=10 … Z=35), and the whole number mod 97 must be 1. Computed a
 * digit at a time, because 34 characters do not fit in a double.
 */
export function isValidIban(value: string | null | undefined): boolean {
  const iban = normalizeIban(value);
  if (!IBAN_SHAPE.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const digits = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const d of digits) remainder = (remainder * 10 + Number(d)) % 97;
  }
  return remainder === 1;
}

export function isValidBic(value: string | null | undefined): boolean {
  return BIC_SHAPE.test((value ?? "").replace(/\s+/g, "").toUpperCase());
}

/** A list row's hint: the IBAN's last four, never more. */
export function ibanTail(last4: string | null): string | null {
  return last4 ? `•••• ${last4}` : null;
}
