/**
 * THE TWO LOCALES, CHECKED AGAINST EACH OTHER.
 *
 * `fr.ts` is typed `Translations`, so a MISSING key is already a compile
 * error. What the compiler cannot see is the two failures that actually reach
 * a screen: a French value that is still the English sentence, and a French
 * value so much longer than the English that it breaks a row it has to fit.
 *
 * ── The length budget is a PROXY, and it is named as one ──────────────────
 * Nothing here measures pixels; Jest has no layout. French runs reliably
 * 15–20% longer than English for the same sentence, and the budget below is
 * 1.9×, which no honest translation of a UI string reaches. What it catches
 * is not a tight fit — the 360 dp French render pass is what covers that —
 * but a translation that has wandered into an explanation.
 */
import { en } from "../locales/en";
import { fr } from "../locales/fr";

type Leaves = Record<string, string>;

function flatten(value: unknown, prefix = ""): Leaves {
  const out: Leaves = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof child === "string") out[path] = child;
    else Object.assign(out, flatten(child, path));
  }
  return out;
}

const ENGLISH = flatten(en);
const FRENCH = flatten(fr);

/**
 * Keys whose two values are legitimately identical — a word French borrowed,
 * a product name, or a string that is only an interpolation. Each is here
 * because it was checked, not because it looked foreign.
 */
const SAME_IN_BOTH = new Set([
  // "A–Z": letters, the same in both (a sort chip, finance/parts.tsx).
  "finance.sort.az",
  // Family words French spells the same (`familyLabel.ts`).
  "contacts.familyLabels.parent",
  "contacts.familyLabels.cousin",
  // Flow (2026-11-20): the web's own French keeps "Flow", "Backlog",
  // "Sprint(s)", "Description", "Date" and "Orange"; "MultiMagic" is the
  // product; the sprint counts and "Sprint 1" are the same words.
  // "Notes" is the card's tab in both: with "Commentaires (1)" the three tabs did not fit at 411 dp (device, 2026-11-20).
  "flow.notes.tab",
  "flow.title",
  "flow.tabs.backlog",
  "flow.color.orange",
  "flow.project.description",
  "flow.project.sprints_one",
  "flow.project.sprints_other",
  "flow.card.description",
  "flow.card.sprint",
  "flow.move.sprint",
  "flow.history.system",
  "flow.sprints.title",
  "flow.sprints.list",
  "flow.sprints.namePlaceholder",
  "fields.types.date",
  "fields.recordClasses.sprint",
  // Tables (2026-11-20): "Tables", "table(s)" and "Kanban" are French words
  // too (the web's French keeps them); "A–Z", "WhatsApp", "+3" and "3 / 25"
  // are letters, a name and numbers.
  "tables.title",
  "tables.baseSort.name_asc",
  "tables.tableCount_one",
  "tables.tableCount_other",
  "tables.viewTypes.kanban",
  "tables.position",
  "tables.whatsapp",
  // "Photos", one word in both (the comment composer's attach menu).
  "tables.activity.attachPhotos",
  // "Type", the same word in both (the new view sheet).
  "tables.viewsSheet.type",
  // "Description", the same word in both (the admin sheets).
  "tables.admin.description",
  "tables.fieldEditor.description",
  "tables.fieldEditor.type",
  "tables.fieldEditor.options",
  "tables.fieldEditor.optionLabel",
  // A file format's name, the same in both.
  "tables.export.xlsx",
  "tables.export.csv",
  // Words the same in both (the form builder).
  "tables.form.label",
  "tables.form.intro",
  "tables.form.tabs.questions",
  "tables.form.tabs.page",
  "fields.more_one",
  "fields.more_other",
  // Signs and letters (the web's French keeps them): >, ≥, <, ≤, A → Z, 1 → 9.
  "tables.ops.gt",
  "tables.ops.gte",
  "tables.ops.lt",
  "tables.ops.lte",
  "tables.sortDir.text.asc",
  "tables.sortDir.text.desc",
  "tables.sortDir.number.asc",
  "tables.sortDir.number.desc",
  // "Assistant", "Import(s)" and "Table" are French words too.
  "tables.history.sources.assistant",
  "tables.history.sources.import",
  "tables.history.kinds.table",
  "tables.history.kinds.imports",
  // Doc Tools: "Pages", "Photos", "Signatures", "Active" and "Signature {{n}}"
  // are French words too (the web's own French for the tool and its list);
  // format names, the three generic font families and the units are the same
  // in both, as is "{{font}} · {{size}} pt".
  ...["doc.tools.pages.title", "doc.intake.photos", "doc.signatures.title", "doc.signatures.active", "doc.signatures.defaultName", "doc.creator.backgrounds.transparent"],
  ...["doc.file.pages_one", "doc.file.pages_other", "doc.pages.count_one", "doc.pages.count_other", "doc.pages.page"],
  ...["doc.creator.sizeValue", "doc.text.sizeValue", "doc.text.fontInfo", "doc.text.fontSans", "doc.text.fontSerif", "doc.text.fontMono"],
  ...["doc.convert.formats.pdf", "doc.convert.formats.jpg", "doc.convert.formats.png", "doc.convert.formats.webp"],
  // Pages' "Pages" filter chip: the web's French is "Pages" too.
  "pages.types.pages",
  // "Versions" is the French word too (the web's French).
  "pages.versions.menu",
  // Storage: app names French keeps ("Pages", "Notes", "Contacts", "Assistant"), and a line that is only its values.
  "pages.storage.apps.page_app",
  "pages.storage.apps.notes",
  "pages.storage.apps.contacts",
  "pages.storage.apps.ai",
  "pages.storage.file",
  // Global search: a product name and words French spells the same way.
  "search.groups.flow",
  "search.kinds.note",
  "search.kinds.contact",
  "search.kinds.conversation",
  "search.kinds.message",
  "search.kinds.signature",
  "search.kinds.document",
  "pages.searchChips.type",
  // "Pause" is the French word too (a player button).
  "pages.view.pause",
  // Only an interpolation: "9 120 / 10 000" — the numbers are localised by
  // toLocaleString, the slash is the same in both.
  "composer.length",
  // Words French took whole, and one product name.
  "chat.title", // "Assistant"
  "thread.admin", // "Admin" — the web's French too
  "pages.share.admin", // "Admin" — a share permission, as thread.admin
  "chat.assistantSpeaker", // "Assistant" — spoken, and the same word as chat.title
  "chat.notifications", // "Notifications"
  "notes.title", // "Notes"
  "files.document", // "Document"
  "thread.message", // "Message"
  "language.english",
  "language.french",
  "answer.pauseReading",
  "notifications.title",
  "scope.notes",
  "scope.contacts",
  // Contacts: the same word in both ("Contacts", "Notes", "fax", "parent",
  // "Photo") and one product name (WhatsApp).
  "contacts.title",
  // SafeZone: the product's name.
  "safezone.title",
  // A card's bank details (web PR #41): the web's French keeps "IBAN",
  // "BIC / SWIFT" and "Secret" too.
  "safezone.field.iban",
  "safezone.field.bic",
  "safezone.form.custom.secret",
  "contacts.labels.fax",
  "contacts.actions.whatsapp",
  "contacts.list.exportTitle",
  "contacts.detail.notes",
  "contacts.form.notes",
  "contacts.form.photoTitle",
  "contacts.documents.title", // "Documents"
  // Family: "parent" and "Parents" are French too, "Distant" as well; the
  // social networks are product names; "{{name}}, {{word}}" is only its
  // interpolations.
  "contacts.family.words.parent.biological.neutral",
  "contacts.tree.rows.parents",
  "contacts.closenessLevels.distant",
  "contacts.family.editTitle",
  "contacts.labels.linkedin",
  "contacts.labels.twitter",
  "contacts.labels.instagram",
  "contacts.labels.facebook",
  "contacts.labels.github",
  "scope.pages",
  "scope.flow",
  "calendar.minutes",
  "calendar.hours",
  "calendar.event",
  "files.photo",
  "sessions.messages_one",
  "sessions.messages_other",
  // Pages: the product name is the web's in both languages (its fr.ts says
  // `spaces: 'Pages'`), "Page" and "Images"/"Audio" are the same word, and
  // the row label is only an interpolation.
  "pages.title",
  "pages.kind.page",
  "pages.rowLabel",
  "pages.types.image",
  "pages.types.audio",
  // The Drive vocabulary that French shares word for word.
  "pages.family.pdf",
  "pages.family.image",
  "pages.family.audio",
  "pages.family.archive",
  "pages.family.page",
  "pages.family.folder",
  // The note toolbar's Image key: the same word in both, as pages.types.image.
  "notes.toolbar.image",
  // "Orange" is the colour's name in both.
  "notes.grid.colors.orange",
  // The product name.
  "home.title",
  // A task's notes: "Notes" in both, as contacts' and the Notes app's.
  "todos.notes",
  // Finance: "Budgets" is the word in both; a row's spoken name is "{{name}}, {{amount}}".
  "finance.tabs.budgets",
  "finance.overview.budgets",
  "finance.help.budgets.title",
  "finance.ledger.openEntry",
]);

describe("the two locales", () => {
  it("have exactly the same keys", () => {
    expect(Object.keys(FRENCH).sort()).toEqual(Object.keys(ENGLISH).sort());
  });

  it("has no empty French value", () => {
    expect(Object.entries(FRENCH).filter(([, value]) => value.trim() === "")).toEqual([]);
  });

  // The failure this catches is a key added to `en.ts` and copied into
  // `fr.ts` to make the compiler happy. It renders English inside a French
  // app, which is worse than a missing translation because nothing reports it.
  it("has no French value that is still the English one", () => {
    const untranslated = Object.keys(ENGLISH).filter(
      (key) => !SAME_IN_BOTH.has(key) && ENGLISH[key] === FRENCH[key],
    );
    expect(untranslated).toEqual([]);
  });

  it("keeps every interpolation the English has", () => {
    const placeholders = (value: string) => (value.match(/\{\{\w+\}\}/g) ?? []).sort();
    const mismatched = Object.keys(ENGLISH).filter(
      (key) => placeholders(ENGLISH[key]).join() !== placeholders(FRENCH[key]).join(),
    );
    // A dropped `{{count}}` renders a sentence with a hole in it, and a
    // mistyped one renders the braces.
    expect(mismatched).toEqual([]);
  });

  it("has no French value that has wandered into an explanation", () => {
    const BUDGET = 1.9;
    const overlong = Object.keys(ENGLISH)
      .filter((key) => ENGLISH[key].length >= 12)
      .filter((key) => FRENCH[key].length > ENGLISH[key].length * BUDGET)
      .map((key) => `${key}: ${ENGLISH[key].length} → ${FRENCH[key].length}`);

    expect(overlong).toEqual([]);
  });

  // The web's French uses U+2019 throughout. An ASCII apostrophe in one
  // string beside a typographic one in the next is the tell that two hands
  // wrote them.
  it("uses the typographic apostrophe in French, as the web does", () => {
    const ascii = Object.entries(FRENCH)
      .filter(([, value]) => /\w'\w/.test(value))
      .map(([key]) => key);

    expect(ascii).toEqual([]);
  });
});

// Home shows both on one screen (docs/QA_FULL.md, 2026-11-07): in French
// they were the same word, "Discussions", for two different places.
describe("Home's tiles say different things", () => {
  it.each(["en", "fr"] as const)("%s: Chats and the assistant's history are not the same word", (lang) => {
    const locale = (lang === "en" ? ENGLISH : FRENCH) as Record<string, string>;
    expect(locale["chat.chats"]).not.toBe(locale["chat.conversations"]);
  });
});
