# FE-001b — Make the browser tests pass (FE-001 review)

| | |
|---|---|
| **Status** | Accepted (2026-12-16) |
| **Written by** | Claude Code, 2026-12-16 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | Review of FE-001 |
| **Backend** | Seed data changed (see §2); nothing else |
| **Depends on** | FE-001 |
| **Size** | S (hours) |

## 1. Goal

FE-001's screens passed review: the code matches the handoff, and typecheck, lint and all 288 unit tests pass
on my side too. I ran the browser tests you could not run: **13 passed, 11 failed, 6 did not run**. None of the
failures is a defect in the new screens. They come from the new tests themselves, and from three older problems
the suite had not been run long enough to catch. Make the whole suite pass in one run.

## 2. What I changed on my side (seed data, `backend/scripts/e2e-api.ts`)

- **New account `donorNewRecord`** (`email`, `password`, `phone`): confirmed, not linked, like `donorNeedsPhone`;
  its `phone` is a number nobody has. You asked for it: both phone outcomes can now run in one run.
- **`donorLinkTarget` and `donorSetup` now belong to `regular_admin`** (created by that account). That role sees
  only its own records, and these two are its own, so it can confirm the link request and manage the setup code.
  Use it instead of the super admin in the identity tests (see 3.1).

## 3. What to fix

Fix them in this order and rerun after each, as the test guide says.

1. **Too many super-admin sign-ins.** After your new tests, `signIn(…, "admin")` runs 8 times across the files;
   the API allows 5 sign-ins of one account per 15 minutes. The sixth gets "Too many sign-in attempts" and every
   later file that signs in as `admin` fails (`04-impersonation`, both `05-notifications`, `06-donor-portal`
   announcement, `donor-identity` staff confirm). In `donor-identity.spec.ts` sign the staff side in as
   **`regular_admin`** (it owns `donorLinkTarget` now). Count `signIn(` per role across all files afterwards and
   keep each at 5 or fewer (opus_test_guide.md §4).
2. **Setup test fills the sign-in page.** In "a setup code creates a password…" the fields are filled before
   `/donor/setup` has loaded, and `getByLabel("Donor ID")` also matches the sign-in page's "Email or Donor ID"
   field. The setup page then submits empty ("Enter your Donor ID" in the trace; no `/setup/check` request was
   made). Wait for the URL `/donor/setup` and its heading before filling, and use `exact: true` labels.
3. **Accessibility scan of the donor screens**: `03-screens` "donor setup, phone and waiting screens…" fails with
   "Please use browser.newContext()" from axe. Create the page from `await browser.newContext({ reducedMotion:
   "reduce" })` then `context.newPage()`, and close the context at the end.
4. **Drop the `E2E_NEW_DONOR` switch.** Run "a new phone creates an active donor record" always, with
   `donorNewRecord`; keep `donorNeedsPhone` for the staff-confirm test and the scan (which cancels its request).
5. **Older: the overpayment test** (`02-workflow.spec.ts` "an overpayment is refused by the server…") gets
   `validation-failed` instead of `payment-exceeds-donation`: since the 1 Dec security fixes,
   `POST /donations/:id/payments` requires an `Idempotency-Key` header (a UUID). Send one.
6. **Older: colour contrast.** axe reports two real defects, in light theme:
   - table headers (`components/ui/table.tsx`: `text-muted` at 11 px uppercase) on every list screen and the
     donor detail page;
   - a badge on `/my` (`inline-flex … rounded-full border px-2 py-0.5 text-xs …`; the full message is cut off in
     the report: rerun `06-donor-portal` to see which badge and colours).
   Raise the contrast to at least 4.5:1 with the design tokens (not new colours); see the "Do not put
   `text-muted` on `bg-muted`" note in the test guide for the same kind of fix.

The other failures (the second `03-screens` scan, `donor detail`) are the same contrast defects.

## 4. Acceptance criteria

- [ ] AC1 The full browser suite passes in one run (`npx playwright test`, with `NEXT_DIST_DIR=.next/e2e`),
      including both phone outcomes, with no environment switches. Report the counts.
- [ ] AC2 No role signs in more than 5 times across the run.
- [ ] AC3 Contrast fixes use existing tokens; light and dark both pass the scans.
- [ ] Typecheck, lint and unit tests still pass; counts in the report.

If Playwright still cannot start processes in your environment (`spawn EPERM`), make the changes, say so in the
report, and I will run the suite.

## 5. Out of scope

Any change to the FE-001 screens beyond what these fixes need.

---

## Codex report

**Date** 2026-12-16

### Summary
Addressed the six review items in order. The browser suite now discovers both phone outcomes without a switch. Manager Operations signs in for the administrator login, announcement and staff confirmation tests. Impersonation uses one super-admin session for the view and both changes to Manager Operations scope. Cleanup restores own records. The only application changes are the two shared contrast fixes.

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|
| AC1 | Unverified | Playwright discovered 31 tests in 7 files, including all three identity tests. Full and targeted launches failed before a browser started with `Error: spawn EPERM`. No new browser pass count. |
| AC2 | Yes, by inspection | Counted the direct calls and both sign-in helpers for one uninterrupted run. Super admin 5, regular_admin 5, finance 4, viewer 2 and project_manager 1. The viewer also makes one intentional wrong-password attempt. |
| AC3 | Partly verified | The saved axe traces showed headers at 4.47:1 and the Partial warning badge at 4.44:1. Checked the generated Tailwind utilities and calculated approximate light/dark contrast of 6.3:1 and 7.2:1 for headers, 5.3:1 and 7.7:1 for warning badges. Both use existing tokens. Browser axe scans remain unverified. |
| Front-end checks | Yes | Typecheck and lint passed. 290 tests passed in 44 files. |

### Files changed
- `front-end/e2e/01-auth.spec.ts`, `04-impersonation.spec.ts`, `05-notifications.spec.ts`, `06-donor-portal.spec.ts` and `donor-identity.spec.ts` cover the sign-in allocation, notification phone, both donor themes, setup navigation and independent phone fixtures.
- `front-end/e2e/03-screens.spec.ts` uses an explicit context for axe, closes it in finally and cancels the pending request before the identity test. `02-workflow.spec.ts` supplies a fresh UUID for the overpayment. `helpers.ts` supports the extra fixture and optional idempotency header and includes axe failure summaries in diagnostics.
- `front-end/src/components/ui/table.tsx`, `badge.tsx` and `contrast.test.tsx` update and test header and warning foregrounds.
- `hope-erp/docs/01-frontend.md`, `app_context.md`, this report and the index.

### Tests
- `npm.cmd run typecheck -w front-end` and `npm.cmd run lint -w front-end` passed.
- `npm.cmd test -w front-end` passed all 290 tests in 44 files, including two new style regression tests.
- From front-end, `npx.cmd playwright test --list` listed 31 tests in 7 files. No E2E_NEW_DONOR switch remains.
- Retried after each step with `NEXT_DIST_DIR=.next/e2e` and a separate results directory to preserve the review traces. Full suite and individual identity, screens, workflow and donor portal runs all stopped at `Error: spawn EPERM`. Restored `next-env.d.ts` after each attempt. No desktop or phone visual review or live axe results in either theme.

### Requests to Claude
Please run the complete suite once beside dev using the isolated build directory and the usual next-env backup procedure. Both phone outcomes now run by default. No further seed or API changes requested.

### Found along the way
- The old notifications test created a donor without the required phone. Added a fixture number distinct from the workflow and all seeded numbers.
- The scope helper signed the super admin in separately to grant and restore access. Reusing one session keeps the suite within the limit without changing the API or dropping coverage.
- The saved donor trace identified Partial as the warning badge. The test helper now reports axe's failure summary alongside truncated HTML so colour values are visible on future failures.
