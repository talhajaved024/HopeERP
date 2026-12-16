# FE-006 — Send a password reset link to your own account

| | |
|---|---|
| **Status** | Accepted (2026-12-16) |
| **Written by** | Claude Code, 2026-12-16 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | "Inside a user tab and users own account in edit A super admin must have the authority to send a password reset link to himself to change his account password. and send the email to his own account." |
| **Backend** | Done and tested (`app_context.md` entry 2026-12-16 "Own password reset link") |
| **Depends on** | nothing |
| **Size** | S (hours) |

## 1. Goal

Today the Users screen hides "Reset password" on your own row (`users-view.tsx`, the `isSelf || !user.isActive`
check), so an administrator can't send a reset link to their own email from there. Offer it on your own account too:
- in the row's ⋯ menu;
- **and** inside the Edit sheet.

## 2. Decisions already made

- **Who:** anyone who can open Users (`users:manage`), for their own account as for others. The owner asked for the
  super admin; it isn't limited to that role because it grants nothing new: anyone can already email themselves a
  link with "Forgot password?". **Don't check role names.** The menu is already behind `users:manage`.
- **Where the email goes:** always the account's own email on record. Nothing to type or choose.
- **Your own account, unlike someone else's:**
  - **You stay signed in** when you send it.
  - You're signed out on every device only once you **use** the link and choose a new password.
  - The email says "You asked for a link to change your password…".
- **Someone else's account:** unchanged. They're signed out at once.
- The existing **"Change password"** dialog (account menu, needs the current password) stays as it is. It's the quick
  way when you remember your password; the link is for when you'd rather confirm by email.

## 3. API contract

No change: `POST /v1/admin/users/:id/reset-password` → `204`. Use the existing `useResetUserPassword` hook.
- For `:id` = your own id it now **doesn't** revoke your session, so don't sign the user out or redirect after it.
- Errors as before:
  - `409 invitation-pending`: invitation not accepted yet;
  - `409 user-inactive`;
  - `429`: rate limit.

## 4. What to build

1. **Row menu (`users-view.tsx`).** Show "Reset password" on your own row as well. Keep hiding it for inactive
   accounts and invitations not yet accepted, as now. Suggested label for both rows: "Send password reset email".
2. **Edit sheet (`edit-user-sheet.tsx`).** Add a small section below the form fields:
   - a heading "Password";
   - one line: "Send a link to <email> to choose a new password.";
   - a secondary button **"Send password reset email"**, which opens the same confirmation as the menu.

   Show it for any active account whose invitation is accepted, your own included. Don't show it for a pending
   invitation, which already has "Resend invitation".
3. **Confirmation (`reset-password-dialog.tsx`).** Pass `isSelf`. The wording differs:

   | | Someone else (unchanged) | Your own account |
   |---|---|---|
   | Title | Send a password reset email? | Send yourself a password reset email? |
   | Description | <Name> will get an email with a link to choose a new password, and will be signed out on every device now. | We'll email a link to **<your email>**. You stay signed in until you use it; choosing a new password signs you out on every device. |
   | Success toast | Password reset email sent to <email> | Reset link sent to <email>. Check your inbox. |
4. Don't close the Edit sheet after sending. The person may still be editing their name.

## 5. Acceptance criteria

- **AC1:** On your own row the ⋯ menu offers "Send password reset email"; confirming calls the API for your own id,
  shows the self wording and toast, and you stay on the Users screen, still signed in.
- **AC2:** The Edit sheet shows the Password section for an active, accepted account, yours and others', and not for a
  pending invitation or a deactivated account. Its button opens the same confirmation.
- **AC3:** For someone else, the wording is unchanged.
- **AC4:** Errors (`409`, `429`) show the API's message through `toastProblem`, as now.
- **AC5:** Unit tests cover AC1–AC3 (MSW), including that `isSelf` picks the wording. The existing users tests still
  pass.
- **AC6:** Typecheck, lint and all front-end unit tests pass. The browser suite still passes; I'll run it. Add one
  browser step if cheap: Manager Operations or the super admin sends themselves the link and is still signed in
  afterwards. Mind the sign-in budget: every account at 4 or fewer sign-ins per run.

## 6. Out of scope

- The forgot-password page, the reset page, and the "Change password" dialog.
- Any change to who may reset other people's passwords.

## 7. Pointers

- `front-end/src/features/users/components/users-view.tsx` (row menu, `isSelf`, `ResetPasswordDialog` usage around
  line 556)
- `front-end/src/features/users/components/edit-user-sheet.tsx` (already receives `isSelf`)
- `front-end/src/features/users/components/reset-password-dialog.tsx`
- Backend behaviour: `backend/src/modules/users/service.ts` `resetUserPassword`; tests in
  `backend/test/integration/users.test.ts` ("an administrator can email a reset link to their own account…").

## Codex report

**Date:** 2026-12-16

### Summary

The Users menu and Edit sheet offer “Send password reset email” for active accounts with accepted invitations, including your own. Both use the same confirmation and existing bodyless request. The self confirmation shows the saved email address and explains when sessions end. Sending closes only the confirmation and preserves unsaved edits.

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|
| AC1 | Yes in MSW, browser pending | The own-row test verifies the self title, address, session wording, empty POST body to the session user's ID, inbox toast and continued access to row actions. The browser step reloads Users to check the session. |
| AC2 | Yes | MSW tests open Edit for self and a colleague, send and check the unsaved name. Pending, expired and inactive cases have no reset action in either location. |
| AC3 | Yes | Row and Edit tests verify the colleague confirmation, immediate sign-out wording and existing success toast. |
| AC4 | Yes | MSW verifies the API messages through toastProblem for both 409 cases and 429. |
| AC5 | Yes | Eight new cases in users-view.test.tsx. The existing Users and Edit tests pass. |
| AC6 | Partial | Typechecks, lint and unit tests passed. Playwright discovered the updated test. The full run is assigned to Claude. |

### Files changed
- Under `front-end/src/features/users/components/` — `users-view.tsx`, `edit-user-sheet.tsx`, `reset-password-dialog.tsx`, `users-view.test.tsx`.
- `front-end/e2e/staff-invite.spec.ts`, `hope-erp/docs/01-frontend.md`, `app_context.md`, this handoff and the handoff index.

### Tests
- `npm run typecheck -w front-end`, `npm run typecheck -w packages/shared` and `npm run lint -w front-end` passed.
- `npm test -w front-end` passed all 379 tests in 52 files.
- `npx playwright test --list` discovered 35 tests in 9 files. The self-reset step reuses the existing Manager Operations session before inviting a colleague. No extra sign-ins. Super admin, Manager Operations and finance remain at four attempts each per clean run, all others at three or fewer.

### Checked in a browser

No visual checks in either theme or at desktop or phone widths. Chromium launch returned `browserType.launch: spawn EPERM`. The browser suite was not run here.

### Deviations from the handoff

None. Eligibility uses the saved account status, so unsaved changes in Edit do not affect email delivery.

### Requests to Claude

Please run the browser suite as planned. No API, seed or permission changes needed.

### Questions for the owner

None.

### Found along the way

The reset descriptions in `README.md` and `packages/shared/src/users.ts` still describe immediate sign-out for every request. Please document the self exception there when convenient. Both files were left unchanged.
