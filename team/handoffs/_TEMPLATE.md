# FE-NNN — <Title>

| | |
|---|---|
| **Status** | Draft · Ready · In progress · Blocked · Done, in review · Changes requested · Accepted |
| **Written by** | Claude Code, YYYY-MM-DD |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | "<the owner's words, quoted>" |
| **Backend** | Done and tested (`app_context.md` entry YYYY-MM-DD "<title>") · Not ready: build against MSW mocks of §3 |
| **Depends on** | FE-… / nothing |
| **Size** | S (hours) · M (a day) · L (several days) |

## 1. Goal

What the user should be able to do when this is finished, and why the owner wants it. Two or three
sentences.

## 2. Decisions already made

Business rules the owner decided, and design decisions Claude made. **Don't reopen these.** If one
seems wrong or unworkable, say so in your report.

- …

## 3. API contract

Everything the screens need from the API. All of it is live on the dev API (:8180) unless §Backend
says otherwise.

| Method | Path (`/v1/…`, call through `/bff/…`) | Permission | Request | Response |
|---|---|---|---|---|
| | | | | |

- **Shared types and schemas** (`@hope/shared`): `…` in `packages/shared/src/<file>.ts`.
- **Errors to handle:** `422 <slug>` → show on field `<x>`; `409 <slug>` → …; `404` → …
- **Lookups:** new `useLookups()` entries or status kinds, if any.
- **Permissions and data scope:** who sees the screen and the actions; what changes for "own records"
  roles and in a read-only view.

## 4. What to build

### Screens and routes

| Route / place | Who sees it (permission) | What it shows and does |
|---|---|---|
| | | |

### Behaviour, step by step

1. …

### States to cover

Loading (skeleton), empty, error, no permission, read-only view, own-records role, phone width, dark
theme.

### Copy

Exact wording where it matters: titles, buttons, confirmations, error messages.

## 5. Acceptance criteria

Claude reviews against these.

- [ ] AC1 …
- [ ] AC2 …
- [ ] Typecheck, lint and front-end tests pass; counts in the report.
- [ ] Unit tests for: …
- [ ] Browser test: `e2e/<file>.spec.ts`: … ; new screens added to the scan in `03-screens.spec.ts`.
- [ ] `hope-erp/docs/01-frontend.md` "as built" updated.

## 6. Out of scope

What not to do in this handoff, even if it looks related.

- …

## 7. Pointers

Existing files to start from or copy patterns from.

- `front-end/src/features/…`

---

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
