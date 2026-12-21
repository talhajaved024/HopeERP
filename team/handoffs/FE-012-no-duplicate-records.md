# FE-012 — Save once, and ask before saving what may already be recorded

| | |
|---|---|
| **Status** | Ready |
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

*Filled in by Codex when the work is done. Set the status at the top to "Done, in review" (or
"Blocked"), and update the row in `team/handoffs/README.md`.*

**Date:** YYYY-MM-DD

### Summary
What was built, in a few lines.

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|
| AC1 | Yes / No / Partly | test name, browser check, … |

### Files changed
- `front-end/src/…`

### Tests
- Commands run and results (counts): typecheck, lint, `npm test -w front-end`, browser tests (which
  files, pass/fail, or "not run" and why).

### Checked in a browser
Which screens, light/dark, desktop/phone. Or "not checked" and why.

### Deviations from the handoff
Anything built differently, and why.

### Requests to Claude
API, shared schema, seed data or permission changes needed. Say whether each one blocks you.

### Questions for the owner
Business-rule questions that came up.

### Found along the way
Defects or risks noticed outside this handoff (and which ones you fixed).
