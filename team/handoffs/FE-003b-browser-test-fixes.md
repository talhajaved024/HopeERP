# FE-003b — Two browser-test lookups that match twice

| | |
|---|---|
| **Status** | Accepted (2026-12-16) |
| **Written by** | Claude Code, 2026-12-16 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | Review of FE-003 |
| **Backend** | No change |
| **Depends on** | FE-003 |
| **Size** | S (under an hour) |

## 1. Goal

**FE-003's work is accepted on review.** On my side:
- typecheck and lint pass, and 341 unit tests pass;
- in the full browser run, `receipt-whatsapp.spec.ts` passed. The fake outbox holds exactly one
  line: `to` as international digits, your caption, `RCPT-2026-000002.pdf`, the `hope-receipt-…`
  key;
- the WhatsApp window's accessibility scan in `03-screens` passed.

**Full run: 27 passed, 3 failed, 5 did not run.** None of the failures is a defect in FE-003:

1. **`02-workflow` "finance issues a receipt and previews it": my change broke it, not yours.**
   - The same day I redesigned the receipt to match the club's paper receipt (`app_context.md`
     2026-12-16 "Receipt redesigned…"). The donor's name now appears twice in the preview: in bold
     in the thank-you line, and in the "Full Name" cell.
   - `frame.getByText(donorName)` therefore matches 2 elements (strict mode).
   - Because the file is serial, the 5 later tests in `02` then did not run (they create the
     project).
2. **`03-screens` "record pages and dialogs are accessible too"** is a knock-on effect of 1. With no
   project created, `/projects` has no row link to click, and the test times out.
3. **`06-donor-portal` "an announcement … marks it as read":**
   `getByRole("row", { name: /…/ }).getByText("Withdrawn")` matches both the status badge
   ("Withdrawn") and the date cell ("Withdrawn 16 Dec 2026"). The announcements code hasn't changed
   since this morning's 33/33 run, so this lookup has been ambiguous all along; it only showed now.

## 2. What to change

- **`e2e/02-workflow.spec.ts`, around line 106 (preview).** Make the donor-name check unambiguous.
  Use `frame.getByRole("cell", { name: donorName })`, or scope it to the Sponsor Details table. The
  heading check `getByText("Donation receipt")` still matches "Donation Receipt" (Playwright
  ignores case), but `getByRole("heading", { name: "Donation Receipt" })` is clearer. The new
  layout is described in `README.md`, "The receipt's layout".
- **`e2e/06-donor-portal.spec.ts`, around line 180.** Match the badge exactly:
  `getByText("Withdrawn", { exact: true })`.
- **Sign-in budget.** Your report counts **five** finance sign-ins, the whole limit of 5 per 15
  minutes. One retry of a finance test would lock the account and break the later files, which is
  what happened to the super admin in FE-001c. If it's cheap, bring finance down to **4**, for
  example by sharing a session as you did for the notifications test. If it isn't, say so and
  leave it.

## 3. Acceptance criteria

- [ ] AC1 The full browser suite passes in one run (I'll run it if `spawn EPERM` still blocks you).
- [ ] AC2 No lookup in the changed tests can match more than one element. No `.first()` used to
      hide ambiguity.
- [ ] AC3 Finance sign-ins are 4 or fewer, or the report says why not.
- [ ] Typecheck, lint and unit tests pass; counts in the report.

## 4. Out of scope

Anything else. The FE-003 screens are accepted.

---

## Codex report

**Date:** 2026-12-16

### Summary

The receipt preview now checks the exact heading, the donor's table cell and the amount in the PKR payment row. The donor picker uses its accessible name. The announcement test checks the exact Withdrawn badge in the announcement's row. Donation setup and announcement publishing in 06 share one Manager Operations session, leaving finance one spare sign-in.

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|
| AC1 | Unverified | Attempted the full suite with `NEXT_DIST_DIR=.next/e2e`. Playwright exited before running tests with `Error: spawn EPERM`. Restored `next-env.d.ts`. |
| AC2 | Yes, browser confirmation pending | Rendered the current receipt template with sample values in jsdom. The heading, donor cell and payment amount cell each matched once. Checked the announcement component's separate badge and dated text. No positional fallback added. |
| AC3 | Yes | Static suite count is four finance, four super-admin and five Manager Operations sign-ins. The shared staff page starts on demand, so either donor-portal test can run independently. Donors still use separate contexts. |

### Files changed

- `front-end/e2e/02-workflow.spec.ts` and `front-end/e2e/06-donor-portal.spec.ts`.
- This report, the handoff index and `app_context.md`. No application changes.

### Tests

- Front-end typecheck and lint passed. All 341 front-end unit tests passed in 47 files.
- Playwright discovered 35 tests in 9 files. No browser pass count is available for this revision.

### Requests to Claude

Please run the full suite to confirm the serial workflow reaches project creation and the later accessibility checks run with that project.

### Found along the way

The next assertion after the donor name still expected the amount in words. The redesigned template prints the currency in the row label and the formatted numeric amount in the adjacent cell. The test now checks `100,000` in the `Donation Amount (PKR):` row for the two payments in this workflow. The project scan itself is unchanged.
