/**
 * A Tables phone cell as people actually fill it (Hatiwal's Sellers table,
 * 2026-11-29): Afghan local numbers with their trunk 0, sometimes two in one
 * cell. Before this parser every digit of the cell was glued into one
 * "number" and WhatsApp answered "isn't on WhatsApp".
 */
import { DEFAULT_PHONE_COUNTRY, parsePhoneNumbers, telLink, whatsappLink } from "../phoneNumbers";

const e164 = (text: string) => parsePhoneNumbers(text).map((p) => p.e164);

describe("parsePhoneNumbers — one number", () => {
  it("defaults a local number to Afghanistan (+93), named once", () => {
    expect(DEFAULT_PHONE_COUNTRY).toBe("AF");
    expect(e164("0791234567")).toEqual(["+93791234567"]);
  });

  it.each([
    ["+33 6 12 34 56 78", "+33612345678"],
    ["0044 20 7946 0958", "+442079460958"],
    ["0093 79 123 4567", "+93791234567"],
    ["+93 79 123 4567", "+93791234567"],
    ["079-123-4567", "+93791234567"],
    ["079 123 4567", "+93791234567"],
    ["(079) 123.4567", "+93791234567"],
  ])("%s → %s", (raw, expected) => {
    expect(e164(raw)).toEqual([expected]);
  });

  it("keeps what the person wrote, for the chooser", () => {
    expect(parsePhoneNumbers(" 079 123 4567 ")[0].raw).toBe("079 123 4567");
  });
});

describe("parsePhoneNumbers — several numbers in one cell", () => {
  it.each([
    ["0791234567 / 0701234567"],
    ["0791234567/0701234567"],
    ["0791234567, 0701234567"],
    ["0791234567; 0701234567"],
    ["0791234567\n0701234567"],
    ["0791234567 - 0701234567"],
    ["0791234567 or 0701234567"],
    ["0791234567 ou 0701234567"],
  ])("%j → two numbers, never glued", (raw) => {
    expect(e164(raw)).toEqual(["+93791234567", "+93701234567"]);
  });

  it("a dash INSIDE a number is not a separator", () => {
    expect(e164("079 - 123 - 4567")).toEqual(["+93791234567"]);
  });

  it("mixes countries", () => {
    expect(e164("+33 6 12 34 56 78 / 0791234567")).toEqual(["+33612345678", "+93791234567"]);
  });

  it("drops a repeat", () => {
    expect(e164("0791234567 / +93 79 123 4567")).toEqual(["+93791234567"]);
  });
});

describe("parsePhoneNumbers — not a phone", () => {
  it.each([[""], ["   "], ["n/a"], ["123"], ["070-123"], ["call me"]])("%j → nothing", (raw) => {
    expect(parsePhoneNumbers(raw)).toEqual([]);
  });

  it("ignores a short fragment next to a real number", () => {
    expect(e164("0791234567 / 12")).toEqual(["+93791234567"]);
  });
});

describe("links", () => {
  it("WhatsApp takes the digits without the plus; the dialer takes +E.164", () => {
    const [p] = parsePhoneNumbers("0791234567");
    expect(whatsappLink(p)).toBe("https://wa.me/93791234567");
    expect(telLink(p)).toBe("tel:+93791234567");
  });
});
