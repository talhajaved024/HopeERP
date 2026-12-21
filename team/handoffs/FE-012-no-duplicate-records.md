# FE-012 — Save once, and ask before saving what may already be recorded

| | |
|---|---|
| **Status** | Accepted (2026-12-21) |
| **Written by** | Claude Code, 2026-12-21 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | "Multiple users will be issuing payments and projects and donors, some may be able to create more than one. So have we catered the duplication in all cases?" Then: "Sure, let's do 1 to 4 first." |
| **Backend** | Done and tested (`app_context.md` entry 2026-12-21, migration `0060`) |
| **Depends on** | FE-011 (do that one first: both change the New Donation form) |
| **Size** | S (half a day) |

## 1. Goal

A form sent twice saves one record, and staff are asked before they record a donation or payment that a colleague may already
have entered.

## 2. API contract

- **`POST /v1/projects` and `POST /v1/vendors`** accept the `Idempotency-Key` header, one per opened form, as donations do. 201 the
  first time, 200 with the same record when repeated.
- **409 `idempotency-key-reused`** on those two: this form was already saved, with other details. That happens when the first answer
  was lost and the user changed something before saving again.
- **`POST /v1/donations`** and **`POST /v1/donations/:id/payments`** accept `warnIfDuplicate: true`. When a matching record exists they
  answer **409 `possible-duplicate`** (`POSSIBLE_DUPLICATE`) and save nothing. `detail` is ready to show. To save anyway, send the same
  body **without** `warnIfDuplicate` and **with the same Idempotency-Key**.
- **`POST` and `PATCH /v1/vendors`**: 409 with `errors[0].path = "phone"` when another vendor has the number. The message names it.

## 3. What to build

1. **New project and Add vendor:** one key per opened form, sent with every attempt. Same pattern as `new-donation-sheet.tsx`.
2. **On `idempotency-key-reused`** for these two: keep the form open, show the API's `detail`, and refresh the list behind it.
3. **New donation and Record payment:** always send `warnIfDuplicate: true` first. On `possible-duplicate`, ask in a dialog:
   title "This may already be recorded", the API's `detail`, and two buttons: **Go back** (focused) and **Save anyway**. Going back
   keeps everything typed. If the user changes something and saves again, send `warnIfDuplicate: true` again.
4. **Vendor phone:** the 409 message appears on the Phone field.

## 4. Acceptance criteria

- **AC1** Two quick submits, or a retry after a lost answer, of New project and Add vendor use one key and leave one record.
- **AC2** Closing and reopening the form uses a new key.
- **AC3** A possible duplicate donation or payment asks first. "Save anyway" saves it once; "Go back" loses nothing typed.
- **AC4** An ordinary donation or payment is saved without any extra question.
- **AC5** A vendor phone number already in use shows the API's message on Phone.
- **AC6** The dialog works by keyboard and is in the axe scan, both themes, 1280 and 360 px.
- **AC7** One browser test: record the same donation twice, be asked, save anyway.
- **AC8** Typecheck, lint, all unit tests and all browser tests pass. Existing browser tests that record equal donations or payments
  may now be asked; answer the dialog there.

## 5. Out of scope

Warning about two people editing the same record (the next handoff), and merging duplicates that already exist.

## Codex report

**Date:** 2026-12-21

### Summary
Each New project and Add vendor form has a key for all its attempts. An earlier save with different details keeps the form open and refreshes the list. New donation and Record payment ask before saving a possible duplicate. Go back preserves the draft. Save anyway confirms just the request that triggered the warning.

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|
| AC1 | Yes | Playwright discarded the first successful response for a project and a vendor. Retrying sent the original key and returned HTTP 200 with the same ID as the original 201. |
| AC2 | Yes | Two component tests compare the keys after a lost response, changed details and closing and reopening the form. |
| AC3 | Yes | Component tests compare the submitted bodies and keys. The browser confirmed a repeated donation and went back before confirming a second payment. |
| AC4 | Yes | The ordinary saves in the same workflow finish without a question. |
| AC5 | Yes | POST and PATCH tests verify that Phone has the 409 message as its accessible description and retains the number. |
| AC6 | Yes | The keyboard tests check initial focus, Enter, Tab and Escape. Axe covered the warning in both themes at both widths. |
| AC7 | Yes | The two PKR 325.00 donations to the same donor have different IDs after explicit confirmation. |
| AC8 | Yes | Both typechecks, lint and the two full suites passed. |

### Files changed
- In `front-end/src/features/` — `create-once.test.tsx`, `use-duplicate-warning.tsx`, `project-manager.test.tsx`, `projects/api.ts`, `projects/hooks/use-projects.ts`, `projects/components/project-form-sheet.tsx`.
- Also in `front-end/src/features/` — `vendors/api.ts`, `vendors/components/vendor-form-sheet.tsx`, `vendors/components/vendors.test.tsx`, `donations/components/new-donation-sheet.tsx`, `donations/components/donation-project-fields.test.tsx`, `payments/components/record-payment-dialog.tsx`.
- `front-end/e2e/02-workflow.spec.ts`, `front-end/e2e/03-screens.spec.ts`, `hope-erp/docs/01-frontend.md`, `team/handoffs/FE-012-no-duplicate-records.md` and `app_context.md`.

### Tests
- `npm run typecheck -w front-end`, `npm run typecheck -w packages/shared` and `npm run lint -w front-end` passed.
- `npm test -w front-end` passed 453 tests in 58 files, including six new tests.
- `npx playwright test --max-failures=1` in `front-end/` with `NEXT_DIST_DIR=.next/e2e` passed all 44 tests. Browser changes are in `02-workflow.spec.ts` and `03-screens.spec.ts`.

### Checked in a browser
Inspected the confirmation in Chromium screenshots at 1280×800 and 360×800 in light and dark. The tests used the disposable stack.

### Deviations from the handoff
The owner limited documentation edits to the reports, front-end spec and change log. The status is updated here. The separate handoff index remains unchanged.

The existing vendor field error handler already maps the phone conflict. The repeated donation in the FE-011 workflow now exercises the confirmation.

### Requests to Claude
None.

### Questions for the owner
None.

### Found along the way
The browser retry tests also check that the vendor saves with its three uploaded images after the lost response.
- An earlier run hit the API’s per-user rate limit when ending impersonation. Money entry now uses the existing Finance session. A separate start found port 8190 in use and waited for the other test stack to finish.
- The first warning scan timed out waiting for the submit spinner behind the dialog. The form stays disabled and pauses that spinner during confirmation.
