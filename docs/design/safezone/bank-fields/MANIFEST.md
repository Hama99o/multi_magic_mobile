# SafeZone payment cards: bank details, « + » fields, quick copy

Port of the web change (multi_magic PR #41, `feat/safezone-card-bank-fields`) to mobile.
Branch `feat/safezone-card-bank-fields`, from `main` 1f6fe09.

## Done means

MUST, on SafeZone › Payment cards (view, create, edit):
- A « Coordonnées bancaires » section: account holder, bank, IBAN, BIC/SWIFT, card PIN (`pin`),
  online-banking ID and password (secret), bank phone.
- IBAN shown in groups of 4, checked with ISO 13616 mod-97, copied without spaces. BIC format check.
- « + Ajouter un champ »: label/value rows with a secret toggle; `custom_fields: []` clears them.
- A copy button on every field, with a toast. Secrets masked behind a reveal eye.
- Quick copy of the card number and the IBAN on the list cell (fetched at the tap).
- The web API names and masking: `?masked=1` gives `iban_last4`; secrets only on the detail call.
- fr + en, design tokens, dark mode, the existing React Query patterns.

MUST NOT:
- Put a secret in the React Query cache (list rows are rebuilt from non-secret fields only).
- Use Reanimated layout or transform animations on list cells.
- Change the web API.

## Criterion → evidence

| Criterion | Evidence |
|---|---|
| IBAN/BIC helpers | `src/screens/safezone/__tests__/bankDetails.test.ts` (red first, then green) |
| Form: bank keys, validation, payload, custom rows | `forms.test.ts` « a card's bank details » |
| API: secret fields, `iban_last4`, custom rows | `src/api/__tests__/safezone.test.ts` |
| Screens: view, edit, list quick copy, offline, double tap, 422, French | `safezoneApp.test.tsx` « a card's bank details » |
| Gates | lint clean, `tsc` clean, SafeZone + API + i18n: 14 suites / 374 tests pass. Full jest 360/361 suites: the one failure (todos « Undo » timing) also fails on untouched `main`. `expo export --platform android` builds. |
| Device: list chips, quick copy | Android emulator, dark mode: the pasted IBAN has no spaces; the card number goes to the sensitive clipboard |
| Device: view | Bank section, IBAN in groups of 4 wrapping, PIN reveal with countdown, custom secret reveal |
| Device: edit | Bad IBAN → checksum error on blur; « + » row added, made secret, saved; double tap on Save → one PUT; data checked in the DB |
| Device: offline | Quick copy offline → « Could not reach MultiMagic. » error toast |
| Device: French, 320 dp, tablet | Labels translated; at 320 dp chips wrap, nothing cut; tablet layout fine |

Contact sheet (fake data only): MultiMagic Pages, space MultiMagic, folder 2026-12-15.

## Unproven

- iOS (no simulator on this box).
- Creating a new card on the device (covered by jest only; it uses the same form).
- Keyboard avoidance checked only by eye on Android (the field stays above the keyboard).
- Bundle-size change against `main` not measured.

## Owner decisions

- `code` is now labelled « Code de facturation / Billing code », as on the web.
- The IBAN is shown in clear on the card screen (as on the web) and copied plainly; the card number
  and the other secrets go through the clipboard guard (cleared after 30 s).
- The brief said `card_pin`; the API field is `pin`, so the app uses `pin`.
- The repo is public: the branch is committed locally, not pushed. Push and PR on your yes.
