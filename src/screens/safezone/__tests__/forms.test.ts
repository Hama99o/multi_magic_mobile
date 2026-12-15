/**
 * Add and edit, as the web's drawers do them (owner, 2026-11-15: "everything
 * doable on mobile"; PasswordDrawer / PaymentCardDrawer / IdentityDrawer in
 * multi_magic): the same fields, the same required ones, the same payload.
 * Invented values only.
 */
import { customFieldsFromItem, emptyForm, formFromItem, generatePassword, toPayload, validateCustomFields, validateForm, FORM_FIELDS, MAX_CUSTOM_FIELDS } from "../forms";

describe("the fields are the web's", () => {
  it("password: title (required), username, email, password, link, note", () => {
    expect(FORM_FIELDS.passwords.map((f) => [f.key, Boolean(f.required)])).toEqual([
      ["title", true], ["username", false], ["email", false], ["password", false], ["link", false], ["note", false],
    ]);
  });
  it("card: name (required), type, number (19), cvv (4), expiry, billing code, the bank details, note", () => {
    expect(FORM_FIELDS.payment_cards.map((f) => f.key)).toEqual([
      "name", "card_type", "card_number", "cvv", "expiry_date", "code",
      "account_holder", "bank_name", "iban", "bic", "pin", "online_banking_id", "online_banking_password", "bank_phone",
      "note",
    ]);
    expect(FORM_FIELDS.payment_cards.find((f) => f.key === "card_number")?.maxLength).toBe(19);
    expect(FORM_FIELDS.payment_cards.find((f) => f.key === "cvv")?.maxLength).toBe(4);
    expect(FORM_FIELDS.payment_cards.find((f) => f.key === "card_type")?.options).toEqual(["credit_card", "debit_card"]);
  });
  it("document: type (one of five), number (required), issued, expires, note", () => {
    expect(FORM_FIELDS.identities.map((f) => f.key)).toEqual(["type", "document_number", "issued_at", "expires_at", "note"]);
    expect(FORM_FIELDS.identities.find((f) => f.key === "type")?.options).toEqual(["passport", "national_id", "drivers_license", "residence_permit", "other"]);
  });
});

describe("validation", () => {
  it("asks for the required field of each kind", () => {
    expect(validateForm("passwords", emptyForm("passwords"))).toEqual({ title: "required" });
    expect(validateForm("payment_cards", emptyForm("payment_cards"))).toEqual({ name: "required" });
    expect(validateForm("identities", emptyForm("identities"))).toEqual({ document_number: "required" });
    expect(validateForm("passwords", { ...emptyForm("passwords"), title: "   " })).toEqual({ title: "required" });
  });
  it("an email must look like one; a date must be a real YYYY-MM-DD", () => {
    expect(validateForm("passwords", { ...emptyForm("passwords"), title: "Mail", email: "not-an-email" })).toEqual({ email: "email" });
    expect(validateForm("identities", { ...emptyForm("identities"), document_number: "X1", issued_at: "2026-02-30" })).toEqual({ issued_at: "date" });
    expect(validateForm("identities", { ...emptyForm("identities"), document_number: "X1", expires_at: "2030-01-31" })).toEqual({});
  });
});

describe("the payload", () => {
  it("is wrapped in the server's root and holds only the permitted keys, trimmed", () => {
    const values = { ...emptyForm("passwords"), title: " Mail ", username: "qa", password: "p w", extra: "x" } as Record<string, string>;
    expect(toPayload("passwords", values)).toEqual({
      password: { title: "Mail", username: "qa", email: "", password: "p w", link: "", note: "" },
    });
    expect(Object.keys(toPayload("payment_cards", emptyForm("payment_cards")))).toEqual(["payment_card"]);
    expect(toPayload("identities", { ...emptyForm("identities"), document_number: "X1" }).identity).toMatchObject({ type: "passport", document_number: "X1" });
  });
  it("a new card defaults to a credit card; a new document to a passport (the web's defaults)", () => {
    expect(emptyForm("payment_cards").card_type).toBe("credit_card");
    expect(emptyForm("identities").type).toBe("passport");
  });
  it("an item prefills the form, title included", () => {
    const item = { kind: "passwords" as const, id: 1, title: "Mail", fields: [
      { key: "username", value: "qa", secret: false }, { key: "password", value: "s3cret-x", secret: true },
    ] };
    expect(formFromItem(item)).toEqual({ ...emptyForm("passwords"), title: "Mail", username: "qa", password: "s3cret-x" });
  });
});

describe("the generator is the web's", () => {
  const AMBIGUOUS = /[0O1lI]/;
  it("20 characters, one of each class, no ambiguous glyph", () => {
    for (let i = 0; i < 50; i++) {
      const p = generatePassword();
      expect(p).toHaveLength(20);
      expect(p).toMatch(/[a-z]/);
      expect(p).toMatch(/[A-Z]/);
      expect(p).toMatch(/[2-9]/);
      expect(p).toMatch(/[!@#$%^&*()\-_=+]/);
      expect(p).not.toMatch(AMBIGUOUS);
    }
  });
  it("draws from the random source it is given", () => {
    let n = 0;
    const p = generatePassword(() => n++);
    expect(p).toHaveLength(20);
  });
});

// Web PR #41 (2026-12-15): « Coordonnées bancaires » and « + Ajouter un champ ».
describe("a card's bank details", () => {
  const card = (over: Record<string, string> = {}) => ({ ...emptyForm("payment_cards"), name: "Test card", ...over });

  it("the bank fields sit in their own section; the PIN and the online-banking login are secret", () => {
    const bank = FORM_FIELDS.payment_cards.filter((f) => f.section === "bank");
    expect(bank.map((f) => f.key)).toEqual(["account_holder", "bank_name", "iban", "bic", "pin", "online_banking_id", "online_banking_password", "bank_phone"]);
    expect(bank.filter((f) => f.secret).map((f) => f.key)).toEqual(["pin", "online_banking_id", "online_banking_password"]);
    expect(FORM_FIELDS.payment_cards.find((f) => f.key === "bank_phone")?.keyboard).toBe("phone-pad");
  });

  it("a wrong IBAN or BIC is refused before anything is sent; empty is fine", () => {
    expect(validateForm("payment_cards", card({ iban: "FR76 3000 6000 0112 3456 7890 188", bic: "BNPAFRP" }))).toEqual({ iban: "iban", bic: "bic" });
    expect(validateForm("payment_cards", card({ iban: "FR76 3000 6000 0112 3456 7890 189", bic: "bnpafrpp" }))).toEqual({});
    expect(validateForm("payment_cards", card())).toEqual({});
  });

  it("the IBAN and BIC are sent without spaces, in capitals; the custom rows go as custom_fields", () => {
    const body = toPayload("payment_cards", card({ iban: "fr76 3000 6000 0112 3456 7890 189", bic: "bnpa frpp", pin: "1234" }), [
      { label: " Locker ", value: "B12", secret: false },
      { label: "", value: "", secret: true },
      { label: "Safe code", value: "0000", secret: true },
    ]).payment_card;
    expect(body).toMatchObject({ iban: "FR7630006000011234567890189", bic: "BNPAFRPP", pin: "1234" });
    expect(body.custom_fields).toEqual([
      { label: "Locker", value: "B12", secret: false },
      { label: "Safe code", value: "0000", secret: true },
    ]);
  });

  it("an emptied list is sent as [] so the server clears it", () => {
    expect(toPayload("payment_cards", card(), []).payment_card.custom_fields).toEqual([]);
  });

  it("other kinds send no custom_fields", () => {
    expect(toPayload("passwords", { ...emptyForm("passwords"), title: "x" }, []).password).not.toHaveProperty("custom_fields");
  });

  it("a value needs a label; at most 30 rows", () => {
    expect(validateCustomFields([{ label: "", value: "x", secret: false }, { label: "", value: " ", secret: false }, { label: "Ok", value: "", secret: false }])).toEqual({ 0: "label" });
    expect(MAX_CUSTOM_FIELDS).toBe(30);
  });

  it("an item prefills the IBAN in groups of four and the custom rows, secret flag kept", () => {
    const item = { kind: "payment_cards" as const, id: 21, title: "Test card", fields: [
      { key: "iban", value: "FR7630006000011234567890189", secret: false, section: "bank" as const },
      { key: "custom-0", label: "Locker", value: "B12", secret: false, section: "custom" as const },
      { key: "custom-1", label: "Safe code", value: "0000", secret: true, section: "custom" as const },
    ] };
    expect(formFromItem(item).iban).toBe("FR76 3000 6000 0112 3456 7890 189");
    expect(customFieldsFromItem(item)).toEqual([
      { label: "Locker", value: "B12", secret: false },
      { label: "Safe code", value: "0000", secret: true },
    ]);
  });
});
