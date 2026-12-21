# FE-013 — Tell the second person when a record changed while they edited it

| | |
|---|---|
| **Status** | Accepted (2026-12-21) |
| **Written by** | Claude Code, 2026-12-21 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | Two people editing the same record: tell the second one that someone else changed it, instead of overwriting. |
| **Backend** | Done and tested (`app_context.md` entry 2026-12-21, migration `0061`) |
| **Depends on** | FE-012 (do that one first) |
| **Size** | S to M (about a day) |

## 1. Goal

Nobody loses a colleague's changes without knowing, and nobody loses what they typed.

## 2. API contract

- `Donor`, `Donation`, `Payment`, `Project` and `Vendor` have `revision`. It is optional in the types only because an API from before
  this release doesn't send it.
- `PATCH` on each accepts `expectedRevision`. If the record was edited since: **409 `record-changed`** (`RECORD_CHANGED`), nothing is
  saved, and `detail` is ready to show. Without `expectedRevision` nothing is checked.
- Payments, allocations and serial donor counts don't raise `revision`.

## 3. What to build

1. **Edit donor, Edit donation, Correct payment, Edit project, Edit vendor** send `expectedRevision`: the revision of the record **the
   form was filled from**. Keep it with the form when it opens. Don't read it from the query cache when saving: a refetch in the
   background would hand you the new number with the old values, and the check would miss the change.
2. **On `record-changed`**, keep the form open and show the API's `detail` with one button, **Load the latest details**. It fetches the
   record again, updates every field the user did not touch, keeps the ones they did (React Hook Form: `reset(latest,
   { keepDirtyValues: true })`), and takes the new revision. The user looks it over and saves again.
3. Where the user's own value differs from the newly loaded one, say so under the field: "Now: <latest value>".
4. **Quick changes that send one value** (moving a project card, switching a vendor on or off) don't send `expectedRevision`.
5. **Small fix from the FE-011 review.** In New donation and Edit donation, a missing Project Type shows its error but the cursor stays
   where it was, so on a phone the message can be off-screen. Move the focus to Project Type, as other missing fields do.

## 4. Acceptance criteria

- **AC1** With the same record open in two forms, the second save is refused with the message and the first save stays.
- **AC2** "Load the latest details" shows the colleague's changes, keeps what the user typed, and the next save works.
- **AC3** A refetch in the background while the form is open does not hide the conflict (unit test).
- **AC4** Recording a payment or allocating while an edit form is open causes no warning.
- **AC5** An API answer without `revision` still lets the user save.
- **AC6** The message works by keyboard and screen reader and is in the axe scan, both themes, 1280 and 360 px.
- **AC7** One browser test with two signed-in people editing one project.
- **AC8** Continue or Save without a required Project Type moves the focus to that field (unit test, both forms).
- **AC9** Typecheck, lint, all unit tests and all browser tests pass.

## 5. Out of scope

Allocation amounts, users, lookups, announcements, campaigns and beneficiaries. Showing who made the change.

## Codex report

**Date:** 2026-12-21

### Summary
Edit donor, Edit donation, Correct payment, Edit project and Edit vendor send the revision that supplied their fields. When a save conflicts, the form stays open and focuses Load the latest details. Reloading keeps local edits, refreshes other fields, identifies differing saved values under the controls and takes the new revision for the next save. New and Edit donation focus a missing Project Type.

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|
| AC1 | Yes | The project manager saved first. The administrator’s stale form showed the API message. The first editor’s representative and deployment area were still present on reload. |
| AC2 | Yes | Component tests exercise all five forms. The browser saved the second representative while retaining the first editor’s area. The vendor test also checks that the uploaded picture is reused. |
| AC3 | Yes | A mounted project query refetches revision 4 while the form is open. The test verifies the PATCH still sends 3 and sends 4 only after the explicit reload. |
| AC4 | Yes | Finance allocated while Edit project was open. Two payments were recorded while another tab had Edit donation open. Both edits succeeded. |
| AC5 | Yes | Existing revisionless fixtures save successfully. Tests comparing the exact PATCH body also check omission. |
| AC6 | Yes | The alert announces the API detail. The button receives focus, Enter reloads, and differing values are associated with their controls. Axe scanned the warning and refreshed form at both widths in both themes. |
| AC7 | Yes | Two signed-in people edited the same project in the workflow test. |
| AC8 | Yes | Both donation forms have component assertions for focus after submitting a missing required type. |
| AC9 | Yes | Both typechecks, lint and both full suites passed. |

### Files changed
- Shared form handling in `front-end/src/components/ui/form.tsx` and `front-end/src/features/use-edit-conflict.tsx`.
- In `front-end/src/features/donations/components/` — `donation-fields.tsx`, `donation-project-fields.tsx`, `donation-project-fields.test.tsx`, `new-donation-sheet.tsx` and `edit-donation-sheet.tsx`.
- In `front-end/src/features/` — `donors/components/donor-form-sheet.tsx`, `payments/components/correct-payment-dialog.tsx`, `project-manager.test.tsx`, `projects/components/project-form-sheet.tsx`, `projects/components/project-form-sheet.test.tsx` and `projects/components/project-vendor-field.tsx`.
- In `front-end/src/features/vendors/components/` — `vendor-form-sheet.tsx`, `vendor-picture.tsx` and `vendors.test.tsx`.
- `front-end/e2e/02-workflow.spec.ts`, `front-end/e2e/03-screens.spec.ts`, `hope-erp/docs/01-frontend.md`, `team/handoffs/FE-013-edit-conflicts.md` and `app_context.md`.

### Tests
- `npm run typecheck -w front-end`, `npm run typecheck -w packages/shared` and `npm run lint -w front-end` passed.
- `npm test -w front-end` passed 459 tests in 58 files, including six new tests.
- `npx playwright test --max-failures=1` in `front-end/` with `NEXT_DIST_DIR=.next/e2e` passed all 46 tests. Browser changes are in `02-workflow.spec.ts` and `03-screens.spec.ts`.

### Checked in a browser
Inspected Chromium screenshots of the project warning and the reloaded draft in light and dark at 1280×800 and 360×800. Checked keyboard focus and accessibility through Playwright and axe. No manual screen reader session. Used the disposable stack.

### Deviations from the handoff
The owner limited documentation edits to the reports, front-end spec and change log. The status is updated here. The separate handoff index remains unchanged.

The project name and type stay together if either was edited, to avoid pairing a draft type with another name. Correct payment reloads the donation and takes the payment with the matching ID. The vendor form keeps local image choices and the upload keys. Project moves and vendor status switches use their existing single-value requests.

### Requests to Claude
None.

### Questions for the owner
None.

### Found along the way
After a reset, blank values for optional donation selects could fail schema validation. The reset now uses the nullable values from the API. The retry test checks that untouched values are left out.
