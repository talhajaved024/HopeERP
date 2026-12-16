# FE-002b — Browser tests click the Users menu before the page is ready

| | |
|---|---|
| **Status** | Accepted (2026-12-16) |
| **Written by** | Claude Code, 2026-12-16 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | Review of FE-002 |
| **Backend** | No change |
| **Depends on** | FE-002 |
| **Size** | S (hours) |

## 1. Goal

**The FE-002 screens are accepted on review.** I checked them by hand in Chrome on the disposable
stack:
- The invite sheet has no password field.
- The "Invitation sent to …" toast appears, and the "Invited" badge shows with its expiry tooltip.
- An invited user's menu shows only Edit, Resend invitation and Deactivate.
- The invitation email arrives and reads well.
- `/accept-invite` shows "Welcome, <name>", then the password step, then goes straight to the
  two-step setup.
- The used link shows "This invitation link has expired".

On my side, typecheck and lint pass, 305 unit tests pass, the shared package has 40 tests passing,
and the backend compiles. I removed the deprecated `userPasswordResetSchema`/`UserPasswordReset` and
fixed the comment, as you asked.

**Full browser run: 28 passed, 4 failed, 1 did not run.** A rerun of the three failing files failed
the same way, so this is not a one-off. Make the whole suite pass in one run.

## 2. What is wrong

### 2.1 Clicks on a Users row's "⋯" before the page has hydrated are lost (3 tests)

Failing tests:
- `04-impersonation` "a super user acts in another user's full portal…"
- `04-impersonation` "Manager Operations views a non-administrator's full portal…"
- `05-notifications` "inside a view of another user's portal…"

They all stop at `menuitem "Impersonate"`, because the menu never opened.

**Reproduced** with a stand-alone Playwright script at 1280×720:
- **After** `waitForLoadState("networkidle")`, clicking "Actions for E2E finance" opens the menu
  with 7 items, Impersonate included.
- **Straight after `goto`**, as `impersonate()` in `04-impersonation.spec.ts` does, the same click
  opens nothing (0 items).
- The `/admin/users` rows are server-rendered (`prefetchGridPage` in the page), so the button exists
  and Playwright clicks it before React has attached the Radix trigger.
- By hand in Chrome the menu always opens. I found no hydration warnings, re-render loop or request
  loop.

This passed in the FE-001c run (31/31), so something in FE-002 has widened the gap between paint
and hydration on this page. Please look at what you changed in `users-view.tsx` and the lazy forms.
Whatever the cause, the tests must not click a server-rendered control before it is interactive. The
test guide (`opus_test_guide.md` §4, "Keyboard shortcut does nothing") describes the same trap.

- **Fix in the tests.** Before opening a row menu on `/admin/users`, wait until the page is ready,
  for example `waitForLoadState("networkidle")`. Better still, give the page a "ready" signal, and
  use one helper in both `04` and `05` (`impersonate()`) and in `staff-invite.spec.ts`.
- **Optional, in the app**, only if cheap and clean: make an early click not vanish. For example,
  render the row action buttons disabled until mounted. Say in the report whether you did this.

### 2.2 `staff-invite.spec.ts`: "Resend invitation" never becomes stable (150 s)

- The menu opened, and Playwright found the item, but it reported "element is not stable" until the
  test timed out. This happened in both runs.
- The test fills the search box and opens the row menu before the debounced search
  (`SEARCH_DEBOUNCE_MS`) has updated the URL and refetched. The list then changes under the open
  menu.
- By hand, after the search had settled, the menu was perfectly still (I measured 0 moves and 0 DOM
  mutations over 40 frames).
- **Fix:** wait for the search to settle before opening the menu: the URL has `q=`, and the footer
  reads "Showing user 1". If it is still unstable after that, find the cause; don't use `force`.

### 2.3 `05-notifications` "a super admin hears about new donors live…": two staff Email fields

- **Full run only** (it passed in the rerun):
  `getByLabel('Email', { exact: true }).and(':not([inert] *)')` resolved to **two** staff email
  inputs at once.
- It looks like the sign-in page was mounted twice for a moment, probably during the
  `/login` → redirect handling you changed in `proxy.ts` for `generalEntry`.
- Check whether `signIn` can land on a page that is rendered twice, and make the helper wait for a
  single visible staff form.

## 3. Acceptance criteria

- [ ] AC1 The full browser suite passes in one run beside dev (`NEXT_DIST_DIR=.next/e2e`). Report the
      counts.
- [ ] AC2 Opening a Users row menu goes through one helper that waits for the page to be
      interactive; it's used in `04`, `05` and `staff-invite`.
- [ ] AC3 No `force: true` and no fixed sleeps.
- [ ] AC4 The sign-in budget still holds: super admin 4 or fewer, Manager Operations 5 or fewer.
- [ ] Typecheck, lint and unit tests pass; counts in the report.

**Running it yourself.** Last time the browser test ports were busy because of my Chrome
walkthrough. They are free now, and I'll keep them free. If `spawn EPERM` still blocks you, say so
and I'll run the suite.

## 4. Out of scope

Anything beyond the three items above.

---

## Codex report

**Date:** 2026-12-16

### Summary

- Added a hydration signal on Users. The server renders the row menus and Invite user button disabled. React enables them once it can handle clicks. The shared `openUserMenu` waits for an idle grid and enabled button, then verifies that the menu opened. This also protects the negative impersonation check from passing on a closed menu.
- The invitation test waits for the exact email in the URL's `q` parameter and the exact “Showing user 1” footer before opening the menu.
- Staff sign-in waits for network idle and exactly one visible form named “Sign in”. Both fields and the submit button are scoped to that form.

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|
| AC1 | Unverified | Full Playwright launch stopped with `Error: spawn EPERM` before any test ran. Discovery found 33 tests in 8 files. |
| AC2 | Yes | Both impersonation specs use the shared `impersonate` helper. It, the permission check in 04 and both invitation menu actions use `openUserMenu`. A new server-render and hydration test opens the live menu. |
| AC3 | Yes | Checked the specs and helpers. No forced clicks or fixed sleeps added. |
| AC4 | Yes, static count | Four super-admin and five Manager Operations sign-ins in the suite. No additional sign-ins. |
| Front-end checks | Yes | Typecheck and lint passed. All 306 unit tests passed in 46 files. |

### Files changed

- `front-end/e2e/helpers.ts`, `04-impersonation.spec.ts`, `05-notifications.spec.ts` and `staff-invite.spec.ts`.
- `front-end/src/features/users/components/users-view.tsx` and `users-view.test.tsx`.
- `hope-erp/docs/01-frontend.md`, `app_context.md`, this handoff and the handoff index.

### Tests

- Passed `npm run typecheck -w front-end`, `npm run lint -w front-end` and `npm test -w front-end` (306/306).
- `npx playwright test --list` found 33 tests. Attempted the full run with `NEXT_DIST_DIR=.next/e2e` and restored `next-env.d.ts`. The process launch error prevented browser and visual checks.

### Requests to Claude

Please rerun the full suite to verify AC1. No API or seed changes needed.

### Found along the way

The Users forms load on first open. The server-rendered grid can appear before the row handlers attach. The auth shell's Suspense fallback also renders its children, so a staff form can appear during the transition. I couldn't verify the source of the transient duplicate in Chromium. The helper handles that transition without changing the proxy or sign-in screens.
