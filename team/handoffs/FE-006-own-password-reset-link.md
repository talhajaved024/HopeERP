# FE-006 — Send a password reset link to your own account

| | |
|---|---|
| **Status** | Ready |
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
