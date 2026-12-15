/**
 * A card's bank details (owner, 2026-12-15; web PR #41 `lib/bankDetails.ts`):
 * the IBAN is shown in groups of four, copied and sent without spaces, and
 * checked with ISO 13616 mod-97 before anything is sent; the BIC is 8 or 11
 * letters and digits. Published example IBANs only: no real account.
 */
import { formatIban, ibanTail, isValidBic, isValidIban, normalizeIban } from "../bankDetails";

describe("IBAN", () => {
  it("is stored and copied without spaces, in capitals (a pasted non-breaking space too)", () => {
    expect(normalizeIban(" fr76 3000 6000 0112 3456 7890 189 ")).toBe("FR7630006000011234567890189");
    expect(normalizeIban(null)).toBe("");
  });

  it("is shown in groups of four, the last group as long as it is", () => {
    expect(formatIban("FR7630006000011234567890189")).toBe("FR76 3000 6000 0112 3456 7890 189");
    expect(formatIban("de89370400440532013000")).toBe("DE89 3704 0044 0532 0130 00");
    expect(formatIban("")).toBe("");
  });

  it("passes the mod-97 check for the published examples, spaced or not", () => {
    for (const iban of ["FR76 3000 6000 0112 3456 7890 189", "DE89370400440532013000", "GB82 WEST 1234 5698 7654 32", "MT84MALT011000012345MTLCAST001S"]) {
      expect(isValidIban(iban)).toBe(true);
    }
  });

  it("fails a wrong check digit, a wrong shape and nothing at all", () => {
    expect(isValidIban("FR76 3000 6000 0112 3456 7890 188")).toBe(false);
    expect(isValidIban("DE88370400440532013000")).toBe(false);
    expect(isValidIban("1234")).toBe(false);
    expect(isValidIban("FR76-3000")).toBe(false);
    expect(isValidIban("")).toBe(false);
  });

  it("a list row hints with the last four only", () => {
    expect(ibanTail("4321")).toBe("•••• 4321");
    expect(ibanTail(null)).toBeNull();
  });
});

describe("BIC / SWIFT", () => {
  it("is 8 or 11 letters and digits (bank, country, place, branch)", () => {
    expect(isValidBic("BNPAFRPP")).toBe(true);
    expect(isValidBic("deutdeff500")).toBe(true);
    expect(isValidBic(" BNPA FR PP ")).toBe(true);
  });
  it("refuses any other length or a digit where the country goes", () => {
    expect(isValidBic("BNPAFRP")).toBe(false);
    expect(isValidBic("BNPAFRPP5")).toBe(false);
    expect(isValidBic("BNPA12PP")).toBe(false);
    expect(isValidBic("")).toBe(false);
  });
});
