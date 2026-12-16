# FE-002 — Staff invitations by email, emailed password resets, donor home redirect

| | |
|---|---|
| **Status** | Accepted (2026-12-16) |
| **Written by** | Claude Code, 2026-12-16 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | "Admin user will Invite now with mail invitation … the password will now user will enter it self … Manager operations role will also have the authority to add/send invitation to other users except the super admin … the forgot password link now will go to this email … the temporary password field will be removed from New User Form." Also: is a donor who signed up with Google kept signed in? |
| **Backend** | Done and tested (`app_context.md` entry 2026-12-16 "Staff invitations by email; Gmail as the sender") |
| **Depends on** | nothing |
| **Size** | M (a day) |

## 1. Goal

An administrator no longer types a password for anyone. Adding a user sends an **invitation email**.
The person opens the link, chooses a password, and goes straight on to set up two-step verification.
"Reset password" on the Users screen emails a reset link. A donor who is still signed in and opens
the site's address lands on their own home page, not on the staff sign-in page.

## 2. Decisions already made

- **Who can invite:** every role with `users:manage`, which today means the super admin and Manager
  Operations (role code `admin`). Only a super admin may give the super admin role. This was already
  true; the role list from `useLookups()` already leaves the super admin role out for everyone else.
- **The invitation link works for 1 hour** (`STAFF_INVITE_TTL_MINUTES = 60`, owner's choice). It
  works once. "Resend invitation" issues a new link and cancels the old one. Deactivating the
  account also stops the link.
- **After choosing a password:** straight on to two-step verification setup (owner's choice). It is
  the same `/mfa` flow as after a first sign-in.
- **An admin's "Reset password" emails a reset link** (owner's choice). The admin never sees or sets
  a password, and the user is signed out at once. Their old password keeps working until they use
  the link; the link lasts 5 minutes, like "Forgot password?".
- **An invited user who hasn't accepted yet cannot sign in.** Any password is refused, like a wrong
  one.
- **Mail goes through the owner's Gmail account.** That is backend only; nothing changes on screen.
- **Donor sessions (the owner's question 4):** already built. A donor signs in with "Continue with
  Google" on the donor side of `/login`, and Google sign-in links to the same account. The session
  lasts **30 days** and survives closing the browser. Signing out ends it; next time the donor
  presses "Continue with Google" again. That is market practice, and we are not adding Google One
  Tap or auto sign-in. The one gap is that the root URL `/` always sends people to `/dashboard`
  (staff). Fix that here (§4.5).

## 3. API contract

All of it is live on the dev API.

| Method | Path (`/v1/…`, call through `/bff/…`) | Permission | Request | Response |
|---|---|---|---|---|
| POST | `/admin/users` | users:manage | `{ email, fullName, role, avatarKey? }`. **No password.** | 201 `AdminUser`, with `invitation.status = "pending"` |
| POST | `/admin/users/:id/resend-invite` | users:manage | no body | 200 `AdminUser` (new `invitation`) |
| POST | `/admin/users/:id/reset-password` | users:manage | **no body now** | 204 |
| GET | `/admin/users`, `/admin/users/:id` | users:manage | | `AdminUser` gains `invitation: AdminUserInvitation \| null` |
| POST | `/auth/invite/check` | public | `{ token }` | 200 `InviteStatus { email, fullName, roleLabel, expiresAt }` |
| POST | `/auth/invite/accept` | public | `{ token, password }` | 200 `LoginResponse`, the same shape as `/auth/login` |

- **Shared types and schemas** (`@hope/shared`):
  - In `packages/shared/src/users.ts`:
    - `userCreateSchema` no longer has `password`.
    - `userPasswordResetSchema` and `UserPasswordReset` are **deprecated**: kept only so the current portal builds; the API ignores the body. Stop importing them; I remove them after FE-002.
    - New: `STAFF_INVITE_TTL_MINUTES` and `AdminUserInvitation { status: "pending" | "expired"; sentAt; expiresAt }`.
    - `AdminUser.invitation`: `null` once the user has set a password.
  - In `packages/shared/src/auth.ts`: `inviteCheckSchema`, `InviteStatus`, `inviteAcceptSchema`.
  - The **front-end typecheck is broken by these changes** (the new-user sheet and two test fixtures missing `invitation`): fix it first (step 1). The dev build itself compiles.
- **Errors to handle:**
  - `/auth/invite/check` or `/accept`: `422` with `errors[0].path === "token"` means the link is
    invalid, used or expired. Show the "This invitation link has expired" state, not a field error.
  - `/auth/invite/accept`: `422` on `password` (too weak, or found in a data breach) → show it on
    the password field.
  - `/auth/invite/*`: `429` → the usual rate-limit message.
  - `resend-invite`: `409 invitation-accepted` or `409 user-inactive` → toast the `detail`.
  - `reset-password`: `409 invitation-pending` or `409 user-inactive` → toast the `detail`.
  - Normally the UI never offers an action that leads to these 409s (see §4.2), but handle them
    anyway.
- **Lookups:** new audit labels come from `status_labels` (`user_invited`, `user_invite_resent`,
  `auth_invite_accepted`, `user_password_reset_link_sent`). No code needed.
- **Permissions:** as before, the Users screen needs `users:manage`. In a read-only view
  (impersonation) these actions are disabled, as the existing ones are.

## 4. What to build

### 4.1 Invite form (was "New user")

Change `features/users/components/new-user-sheet.tsx`:
- Title "Invite user"; submit button "Send invitation".
- Remove the temporary password field. Delete `temp-password-field.tsx`, plus `password.ts` and its
  test if nothing else uses them.
- Under the form, a hint: "We'll email them a link to choose their own password. The link works for
  1 hour."
- On success: close the sheet and toast "Invitation sent to <email>".
- Name the toolbar button that opens the sheet "Invite user".

### 4.2 Users list and actions

In `users-view.tsx`:
- **Status column / badge.** When `invitation` isn't null, show "Invited" (neutral) if `status` is
  `"pending"`, or "Invitation expired" (warning) if `"expired"`, in place of or beside the
  active/inactive badge. The tooltip or title gives the expiry time in the user's local time.
- **Row actions when `invitation !== null`:**
  - "Resend invitation": no confirm dialog. Toast "A new invitation was sent to <email>"; the old
    link stops working.
  - Edit and Deactivate stay.
  - Hide "Reset password", "Reset two-step verification", "Sessions" and "Impersonate": none applies
    to an account that has never signed in (`impersonable` is already false).
- **Row actions when `invitation === null`:**
  - "Reset password" opens a **confirm dialog** with no password field. Title "Send a password reset
    email?". Body: "<name> will get an email with a link to choose a new password, and will be
    signed out on every device now." Button "Send email".
  - On 204, toast "Password reset email sent to <email>".
  - Rewrite `reset-password-dialog.tsx` for this.

### 4.3 New public page `/accept-invite?token=…`

- Add it under `app/(auth)/accept-invite/page.tsx`, beside `reset-password`, and add
  `"/accept-invite"` to `PUBLIC_PATHS` in `src/proxy.ts`.
- **On opening:** call `/auth/invite/check`.
  - **Valid:** heading "Welcome, <fullName>". Line: "Choose a password for <email> (<roleLabel>)."
    Then two fields, "Password" and "Repeat password", with the same strength hint as reset
    password. Button "Set password and continue". Show a countdown or "This link expires at
    <time>", as the reset page does.
  - **Invalid or expired:** heading "This invitation link has expired". Body: "Invitation links work
    for 1 hour and only once. Ask whoever invited you to send it again." Add a link to `/login`.
- **On submit:** call `/auth/invite/accept`.
  - `mfaRequired: true` → `setPendingMfa(ticket, enrollmentRequired)` then
    `router.push("/mfa")`, exactly as `login-form.tsx` does. Use client navigation: the ticket lives
    in module memory and a full reload loses it.
  - `mfaRequired: false` → `router.replace("/dashboard")`.
- **The repeat-password field** is a front-end refinement: `inviteAcceptSchema.extend({
  confirmPassword }).refine(...)`, like the donor setup form.
- **The token comes from the URL.** Strip it from the address bar after reading it, if the reset
  page does that; follow the reset page's pattern either way.

### 4.4 Sign-in page

No change. "Forgot password?" already emails a link, and it now goes through Gmail.

### 4.5 A signed-in donor opening the site

- Today `app/page.tsx` redirects `/` → `/dashboard`, so a donor whose session is still valid lands on
  the staff sign-in page.
- Make `/` and `/login` (without `?as=donor`) send a visitor who has **no staff session but a donor
  session** to the donor home (`DONOR_HOME_URL`).
- Do it in `src/proxy.ts`, where both sessions' cookies are already handled. Reuse the existing
  `rotate("donor")` logic that `/login?as=donor` uses.
- A staff session wins when both exist.
- Don't change anything for staff.

### States to cover

- Accept page: loading (while the link is checked), valid, expired, submitting, weak or breached
  password, rate limited.
- Phone width and dark theme for the accept page and the invite sheet.

## 5. Acceptance criteria

- [ ] AC1 The invite form has no password field; sending it shows the toast, and the list shows the
      user as "Invited".
- [ ] AC2 "Resend invitation" and the status badge work for pending and expired invitations; reset,
      two-step reset, sessions and impersonate are hidden for invited users.
- [ ] AC3 "Reset password" sends the email after a confirm dialog with no password field.
- [ ] AC4 `/accept-invite` checks the link, sets the password, and ends on the two-step setup screen
      with no extra sign-in.
- [ ] AC5 An expired, used or unknown link shows the expired state.
- [ ] AC6 A donor with a live session who opens `/` or `/login` lands on the donor home; staff
      behaviour is unchanged.
- [ ] Typecheck, lint and front-end tests pass; counts in the report.
- [ ] Unit tests (MSW):
  - the invite sheet (no password; success toast; 409 duplicate email on the email field);
  - users-view actions per invitation state;
  - the reset confirm dialog;
  - the accept page: valid, expired, weak password, MFA hand-over;
  - the proxy rule for donor redirects, if the proxy has tests.
- [ ] Browser test (`e2e/staff-invite.spec.ts`):
  - An admin invites a user.
  - The test reads the invitation link from the test API's outbox, then opens it.
  - It sets a password and lands on the two-step setup screen, completing it if the existing helpers
    make that easy.
  - **The outbox:** the browser-test API now writes every email it sends to
    `front-end/e2e/.auth/outbox.jsonl`, one JSON object per line: `{ to, subject, text }`. The link
    is `…/accept-invite?token=…` in `text`.
  - **Sign-in budget:** use `regular_admin` (Manager Operations) for the inviting, and count it
    against the 5-sign-in budget (it is at 5 now).
- [ ] Browser test: a donor signed in who opens `/` lands on `/my`. Add it to
      `06-donor-portal.spec.ts`, using the donor's existing session; it needs no new sign-in.
- [ ] Scan `/accept-invite` (valid and expired) and the invite sheet in `03-screens.spec.ts`.
- [ ] `hope-erp/docs/01-frontend.md` "as built" updated (route table: `/accept-invite`; Users
      screen).

If Playwright still can't start in your environment (`spawn EPERM`), say so; I'll run the suite.

## 6. Out of scope

- Any change to the donor sign-in page.
- Google One Tap or auto sign-in.
- Bulk invitations.
- Showing who sent an invitation; the audit log already records it.

## 7. Pointers

- `features/users/components/new-user-sheet.tsx`, `reset-password-dialog.tsx`, `users-view.tsx`,
  `features/users/api.ts`, `hooks/use-users.ts`.
- `app/(auth)/reset-password/page.tsx` and its form: the link check, countdown and expired state to
  copy for `/accept-invite`.
- `features/auth/components/login-form.tsx`: the MFA hand-over (`setPendingMfa` + `router.push("/mfa")`).
- `features/donor-auth/components/donor-setup-form.tsx`: the repeat-password pattern.
- `src/proxy.ts`: `rotate("donor")` and the `/login?as=donor` redirect.

---

## Codex report

**Date:** 2026-12-16

### Summary

Fixed the contract errors first. Administrators invite staff and send reset emails without entering passwords. Invitees choose a password, then continue to MFA setup or the dashboard according to the API response. Donor-only sessions resume at `/my` from the site root and ordinary sign-in.

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|
| AC1 | Yes, unit tested | MSW verified the invite payload, email conflict, success toast and sheet close. The grid renders Invited for pending records. |
| AC2 | Yes, unit tested | Pending and expired badges, local expiry, available actions, bodyless resend, inactive and read-only controls, and stale 409 detail. |
| AC3 | Yes, unit tested | The dialog asks for confirmation with no input. MSW verified the empty request, 204 toast and 409 detail. |
| AC4 | Implemented, browser verification pending | MSW verified the link check, password matching, submitted fields, breached password, 429, in-memory ticket and both navigation branches. The browser test continues through enrollment and recovery code acknowledgement. |
| AC5 | Yes, unit tested | Token errors at check and acceptance show the expired state. A replacement link and the invalidated original are covered in Playwright. |
| AC6 | Yes, unit tested | Proxy tests cover both entry points, donor renewal, cookie deletion, staff priority and protected routes. The donor browser test reuses its live session. |

### Files changed

- Under `front-end/src/features/users/`, updated `api.ts`, `hooks/use-users.ts`, `search-params.ts`, the new-user sheet and its tests, edit-user test fixture, Users view and tests, and reset-password dialog. Removed `components/temp-password-field.tsx`, `password.ts` and `password.test.ts`.
- Added `front-end/src/app/(auth)/accept-invite/page.tsx`, `features/auth/components/accept-invite-form.tsx` and its tests. Updated `features/auth/api.ts`, `proxy.ts` and added `proxy.test.ts`. The local confirmPassword refinement stays in the form. As on reset, the token remains in the URL until navigation.
- Under `front-end/e2e/`, added `invitation.ts` and `staff-invite.spec.ts`. Updated `02-workflow.spec.ts`, `03-screens.spec.ts` and `06-donor-portal.spec.ts`.
- Updated `hope-erp/docs/01-frontend.md`, `app_context.md`, this handoff and the handoff index.

### Tests

- Passed `npm run typecheck -w front-end`, `npm run typecheck -w packages/shared` and `npm run lint -w front-end`.
- `npm test -w front-end` passed **305 tests in 46 files**.
- `npx playwright test --list` found **33 tests in 8 files**. The full run stopped before any test with `Error: http://localhost:8190/healthz is already used`. Both 8190 and 3190 were occupied. I left the existing processes alone. A separate Chromium launch for mocked visual checks failed with `browserType.launch: spawn EPERM`. Browser behavior, axe scans and visual checks at desktop and 360 px in light and dark remain unverified. No real mail sent or development records created.
- The workflow uses one super-admin session for Lookups and audit/import. Static suite counts are four super-admin and five Manager Operations sign-ins. The invitation test uses Manager Operations and a separate anonymous browser context for the recipient.

### Requests to Claude

Please run the browser suite on a fresh disposable stack. The portal no longer imports either deprecated reset export. They can be removed.

### Found along the way

- The comment in `packages/shared/src/users.ts` says resend returns 204 and still mentions setting a temporary password. The controller and handoff agree on 200 with the updated user for resend. Please update the comment when removing the deprecated exports.
- Guarded the invite sheet against direct `?new=true` access in read-only views. Deactivation and reactivation copy for invitees now explains what happens to the link.
