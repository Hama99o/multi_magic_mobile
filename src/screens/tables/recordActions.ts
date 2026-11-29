/**
 * What a phone value can do (the web's `cells.tsx` green WhatsApp button,
 * plus a call). Pure, so the URLs are tested, not eyeballed.
 *
 * A cell can hold several numbers ("0791234567 / 0701234567"): each is
 * parsed on its own by `lib/phoneNumbers.ts`, never glued into one.
 */
import { parsePhoneNumbers, telLink, whatsappLink, type ParsedPhone } from "@/lib/phoneNumbers";

export type PhoneActionKind = "call" | "whatsapp";

export interface PhoneTarget {
  /** As written in the cell, for the chooser. */
  label: string;
  url: string;
}

/** Per action, the numbers it can reach: one is a tap, several ask which. */
export function phoneActions(raw: string): { kind: PhoneActionKind; targets: PhoneTarget[] }[] {
  const numbers: ParsedPhone[] = parsePhoneNumbers(raw);
  if (!numbers.length) return [];
  return [
    { kind: "call", targets: numbers.map((n) => ({ label: n.raw, url: telLink(n) })) },
    { kind: "whatsapp", targets: numbers.map((n) => ({ label: n.raw, url: whatsappLink(n) })) },
  ];
}
