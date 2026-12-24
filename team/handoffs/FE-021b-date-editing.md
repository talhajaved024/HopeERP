# FE-021b — Editing part of a date

| | |
|---|---|
| **Status** | Accepted (2026-12-24) |
| **Written by** | Claude Code, 2026-12-23 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | Review of FE-021 |
| **Backend** | No change |
| **Depends on** | FE-021 (still uncommitted in the working tree: keep it, build on it) |
| **Size** | S |

## 1. Review of FE-021

Everything in FE-021 is accepted except typing in `DatePicker` (AC4). Checks run by Claude: typechecks and lint pass, 581 unit tests, 52 of 52 browser tests,
your production controls test, and a separate production run of New donation and the public donation form at 360 px (nothing blocked, no page errors,
44 px controls, 16 px text). JavaScript per route is the same as in your report. No test was removed or weakened.

**The fault.** As soon as the text is a valid date, `type()` clears the draft and the field shows the normalised date, so the cursor jumps to the end.
`1/12/2026` is already valid, so editing the day or month of an existing date fails. In Chromium, starting from `23/12/2026`:

| Edit | Wanted | Shown |
|---|---|---|
| Select the day, type 15 | 15/12/2026 | 01/12/20265 |
| Delete the day with Delete twice, type 15 | 15/12/2026 | 03/12/202615 |
| Backspace the 2 of the month, type 1 | 23/11/2026 | 23/01/20261 |
| Select the month, type 10 | 23/10/2026 | 23/01/20260 |

Changing only the year or replacing the whole date works. All existing tests clear the field first, so none showed it.

## 2. What to change

`components/ui/date-picker.tsx` only:

- Keep the typed text while the user is in the field, also when it is a valid date. Send the value as now.
- Show the normalised `DD/MM/YYYY` when the field loses focus and the text is valid. An invalid text stays with its error, as now.
- A date picked in the calendar, Clear, and a value changed from outside still replace the text at once.

Tried by Claude on a copy, all four cases above then pass: in `type()`, `setDraft(iso ? { text: next, source: iso } : undefined)` for a valid date, and in `onBlur`,
clear a draft that has no error before calling the caller's `onBlur`. You may solve it another way.

## 3. Acceptance criteria

- [ ] AC1 The four edits above give the wanted date, for a required and an optional field. Unit tests set the cursor or selection and don't clear the field first.
- [ ] AC2 One browser test edits only the day of an existing date with the keyboard and checks the field and the value.
- [ ] AC3 `5/1/2026` shows `05/01/2026` after leaving the field. An impossible or out-of-range date still blocks Save with its error.
- [ ] AC4 The calendar, Clear, Today, "All dates", Back and "load the latest details" still replace the text.
- [ ] Typecheck, lint, all unit tests and the full browser suite pass, with counts in the report.

## 4. Out of scope

Anything else in FE-021, and FE-020.

---

## Codex report

**Date:** 2026-12-23

### Summary
DatePicker keeps the text and caret in place while someone edits a date. It sends each valid `YYYY-MM-DD` value immediately and formats the display on blur. An invalid edit stays visible with its error and prevents Save.

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|
| AC1 | Yes | Reproduced all four failures before the fix. Eight unit cases start at `23/12/2026` and select the day or month, delete twice or use Backspace. They assert text, caret position and saved ISO value for required and optional fields. |
| AC2 | Yes | In the existing Audit test, Home and Shift+Right select just the day. Typing 1 then 5 shows `1/02/2024` then `15/02/2024`, sets `from=2024-02-15` and keeps the correct date after Tab. |
| AC3 | Yes | `5/1/2026` becomes `05/01/2026` on Tab. Text months also format on blur. Day 32 and a day beyond the maximum both keep an error and block Save in either field type. |
| AC4 | Yes | Unit tests cover a calendar pick, Clear, Today and replacing a focused draft when the parent supplies a different date. Browser tests cover All dates, Back and loading the latest details after a conflict. |

### Files changed
- `front-end/src/components/ui/date-picker.tsx` and `front-end/src/components/ui/date-picker.test.tsx`
- `front-end/e2e/03-screens.spec.ts` (one existing test)
- `team/handoffs/FE-021b-date-editing.md`, `team/handoffs/README.md` and `app_context.md`

### Tests
- `npm run typecheck -w front-end`, `npm run typecheck -w packages/shared` and `npm run lint -w front-end` passed.
- `npm test -w front-end -- --maxWorkers=6` passed 593/593 tests in 73 files, including all 17 DatePicker tests.
- `npx playwright test` in `front-end/` passed 52/52 in 14 minutes on the disposable Chromium stack. The Audit test checks both themes at 360 and 1280 px and edits the date at 360 px.

### Limits and requests to Claude
No API, shared type, seed or permission changes requested. No deviations. The keyboard edit was automated in Chromium. No physical phone, Safari or Firefox check.
