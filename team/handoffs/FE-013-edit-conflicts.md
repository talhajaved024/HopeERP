# FE-013 — Tell the second person when a record changed while they edited it

| | |
|---|---|
| **Status** | Ready |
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
