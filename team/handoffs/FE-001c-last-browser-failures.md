# FE-001c — The last three browser-test failures

| | |
|---|---|
| **Status** | Accepted (2026-12-16) |
| **Written by** | Claude Code, 2026-12-16 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | Review of FE-001b |
| **Backend** | No change |
| **Depends on** | FE-001b |
| **Size** | S (an hour or two) |

## 1. Goal

FE-001b worked: I ran the full suite beside dev and **28 of 31 tests pass**, including all three donor identity
tests, both phone outcomes and every light-theme list scan (the contrast fixes hold). Typecheck, lint and 290 unit
tests pass on my side too. Three failures remain. One is a real accessibility defect; the other two are test timing.

## 2. What to fix

1. **Real defect: the "Mark as read" button in the donor announcements panel.** axe
   `label-content-name-mismatch` on `donor announcements panel` (`06-donor-portal.spec.ts` "an announcement written
   by an administrator…"). In `features/donor-portal/components/donor-announcements.tsx` the button shows "Mark as
   read" but its `aria-label` is `Mark “<title>” as read`. The visible text must be part of the accessible name,
   so speech users can say what they see. Make the accessible name start with the visible text, for example
   "Mark as read: <title>". Check the "Got it" button on the home page banner (line ~179) the same way. Update the
   unit tests that look the buttons up by name. Previous runs never reached this scan because the test failed at
   sign-in.
2. **Ctrl+K pressed while the dashboard is loading.** `03-screens.spec.ts` "record pages and dialogs are
   accessible too" (line ~99) presses Control+k right after `goto("/dashboard")`, and the palette never opens. This
   is the trap in `opus_test_guide.md` §4: wait for the dashboard's heading and `networkidle` before pressing.
3. **Super-admin sign-ins have no headroom.** The `05-notifications` "inside a view…" failure was "Too many sign-in
   attempts". When item 2 failed, Playwright restarted the worker and `03-screens`' `beforeAll` signed the super
   admin in again: a sixth sign-in within 15 minutes. With exactly 5 of 5 planned, any retry breaks a later file.
   Get the super admin to **4 sign-ins or fewer** per run (reuse a session, or move a test that does not need the
   super admin to `regular_admin`), so one restart can't cascade.

## 3. Acceptance criteria

- [ ] AC1 The announcement buttons' accessible names contain their visible text; unit tests updated.
- [ ] AC2 The command-palette step waits for the page to be ready.
- [ ] AC3 Super admin signs in 4 times or fewer in a full run; give the count per role in the report.
- [ ] Typecheck, lint and unit tests pass; counts in the report.
- [ ] If you can't run Playwright (`spawn EPERM`), say so; I will run the full suite.

## 4. Out of scope

Anything else.

---

## Codex report

**Date** 2026-12-16

### Summary
The panel button now starts its accessible name with “Mark as read” and includes the announcement title. The home banner already starts with “Got it”. Both keyboard tests in the screen scan now wait for the dashboard to finish loading. The two notification tests share one super-admin session.

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|
| AC1 | Yes | Unit tests assert the exact accessible names and visible text of both buttons and check that a read announcement has no individual read action. |
| AC2 | Yes, by inspection | Both shortcut tests call `openDashboardForShortcuts()`, which waits for the level-one Welcome back heading and `networkidle` before keyboard input. |
| AC3 | Yes, by inspection | Planned staff sign-ins including helpers for an uninterrupted run are admin 4, regular_admin 5, finance 4, viewer 2 and project_manager 1. The super admin signs in once each in 02, 03, 04 and 05, leaving one extra attempt. |

### Files changed
- `front-end/src/features/donor-portal/components/donor-announcements.tsx` and `donor-announcements.test.tsx`.
- `front-end/e2e/03-screens.spec.ts` and `front-end/e2e/05-notifications.spec.ts`.
- `hope-erp/docs/01-frontend.md`, `app_context.md`, this report and the handoff index.

### Tests
- `npm.cmd run typecheck -w front-end` and `npm.cmd run lint -w front-end` passed.
- `npm.cmd test -w front-end` passed 290 tests in 44 files.
- Playwright discovery listed 31 tests in 7 files. The focused run of 03, 05 and 06 with `NEXT_DIST_DIR=.next/e2e` stopped at `Error: spawn EPERM` before any browser test. Restored `next-env.d.ts`. No live axe, keyboard, notification or visual checks completed here.

### Requests to Claude
Please rerun the full browser suite as planned to verify the three fixes together. No API or fixture changes needed.

### Found along the way
No further issues found.
