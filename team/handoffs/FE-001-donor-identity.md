# FE-001 — Donor identity: phone step, staff setup codes, link requests, donation journey

| | |
|---|---|
| **Status** | Accepted (2026-12-16) |
| **Written by** | Claude Code, 2026-12-16 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | "a donor comes in and signup through donors portal … that donor needs to be registerd inside the donors list in the main staff portal and allocating him donor ID automatically … we need to adda tracking history in donors portal how his doantion was moved form the doantion till the implementation of the project. … could also request from the staff … that he/she needs a login password then the staff will also be able to provide them with that donor's ID will now be his username … then it moves to ask for new password and repeat pasword … if a donor signups from an account using google signup then the first thing it must ask from that user in a popup is to provide your phone number … if allready exists a record against that phone number then that account of donor is attached/linked to its own donations." |
| **Backend** | Done and tested (`app_context.md` entry 2026-12-16 "Donor identity: phone numbers, setup codes, link requests, journey") |
| **Depends on** | nothing |
| **Size** | L (several days) |

## 1. Goal

Every donor portal account ends up attached to exactly one donor record with a Donor ID, so that the donor sees
their own donations. A donor who signs up (Google or password) is asked for their phone number first; the number
finds or creates their record. A donor who never signs up can ask staff for access: staff give a one-time setup
code, and the donor sets a password with their Donor ID and that code. Each donation shows a tracker from "Donation
received" to "Project completed", with a dated history, and the donor can download the completion report of a
finished project.

## 2. Decisions already made

Owner's decisions (16 Dec 2026). **Don't reopen these.**

- **The phone number is required and unique.** One active donor per number, from 16 Dec 2026 on: donors that
  already shared a number keep it, but nobody new can take it. "0300 1234567" and "+92 300
  1234567" are the same number (the server compares them in one form).
- **After sign-up the phone number comes first.** Until the account is linked to a record, the portal shows
  nothing but the phone step (and announcements, sign-out).
- **A phone match on a record staff added is confirmed by staff**, because a typed number proves nothing. If that
  record also has the account's confirmed email, the server links at once. While staff decide, the donor sees a
  "we're checking" screen, never the record's data.
- **Staff-given access = Donor ID + one-time setup code.** The code: 8 characters, shown once as `ABCD-EFGH`,
  valid 7 days, cancelled after 5 wrong tries, a new code cancels the old one. The same code resets the password of
  a donor who already has an account.
- **Completion report:** the donor downloads a copy **without the names of other donors**. No bell notification
  for donors, no other completion extras.

Claude's design decisions (also settled):

- The donor signs in with **email or Donor ID** in one field ("Email or Donor ID").
- Accounts set up from a code have **no email**. Such a donor recovers by asking staff for a new code. Hide
  "Forgot your password?" help that assumes an email only where it would mislead; the link itself stays.
- Records created online have **no owner** (`created_by` NULL): only roles that see all records manage them.
- Password sign-ups get the same phone step as Google sign-ups.
- Reversed payments and voided receipts never appear in the journey.

## 3. API contract

All live on the dev API (:8180). Call through `/bff/…` as usual. Donor routes are under `/bff/donor-portal/…`.

### Donor side

| Method | Path | Access | Request | Response |
|---|---|---|---|---|
| POST | `/donor-portal/auth/login` | public | `DonorLogin` = `{ identifier, password }` (email **or** Donor ID) | `{ donor: DonorSession }` |
| POST | `/donor-portal/auth/setup/check` | public | `DonorSetupCheck` = `{ donorCode, code }` | `DonorSetupCheckResult` = `{ fullName, expiresAt }` |
| POST | `/donor-portal/auth/setup` | public | `DonorSetup` = `{ donorCode, code, password, confirmPassword }` | `{ donor: DonorSession }` + donor cookies (signed in) |
| GET | `/donor-portal/me` | any donor session | – | `DonorSession` |
| POST | `/donor-portal/me/phone` | any donor session | `DonorPhone` = `{ phone }` | `DonorSession` (the new state) |
| POST | `/donor-portal/me/link-request/cancel` | any donor session | – | `DonorSession` |
| GET | `/donor-portal/donations`, `/donations/:id` | linked donor | – | `{ data: DonorDonation[] }`, `DonorDonationDetail` (now with `currentStep`, `journey`, `completionReports`) |
| GET | `/donor-portal/projects/:projectId/completion-report` | linked donor | – | 302 to the PDF (60-second link). Use it as a plain link/`<a download>`, like the receipt download |

- **Shared** (`packages/shared/src/donor-portal.ts`): `donorLoginSchema`, `donorSetupCheckSchema`,
  `donorSetupSchema`, `donorPhoneSchema`, `canonicalDonorCode`, `normaliseAccessCode`, `formatAccessCode`,
  `DonorSession` (now has `state`, `linkRequest`; `donorId`, `donorCode`, `email` can be null),
  `DonorAccountState`, `DonorLinkRequestState`, `DONOR_JOURNEY_STEPS`, `DonorJourneyStep`, `DonorJourneyEvent`
  (a union on `type`), `DonorJourney`, `DonorCompletionReport`. Constants in `constants.ts`:
  `DONOR_ACCESS_CODE_TTL_DAYS`, `DONOR_ACCESS_CODE_MAX_ATTEMPTS`, `DONOR_ACCESS_CODE_LENGTH`.
- **`DonorSession.state`** drives the donor area:
  - `active`: everything as today.
  - `needs_phone`: show the phone step (see §4). `linkRequest` may be `{ status: "rejected", note, decidedAt }`:
    show that staff could not confirm the earlier number, with their note.
  - `pending_confirmation`: show the waiting screen with a "Use a different number" action (cancel).
- **Errors to handle:**
  - `403 donor-not-linked` from any donor data route: the session is not linked. Refetch `/me` and show the phone step.
  - `/me/phone`: `422` on `phone` (format); `409` with a field error on `phone` and slugs `link-request-pending`,
    `phone-already-set`, `record-has-account`, `link-rejected`, `phone-shared` (the number is on several
    records from before the rule; the message tells the donor to contact HOPE Club). Show the server's message on
    the field.
    `429`: the usual "too many tries" handling.
  - `/auth/setup/check` and `/auth/setup`: one `422` with a field error on `code` for every refusal (unknown Donor
    ID, wrong/used/expired/cancelled code). `422` on `confirmPassword` when the passwords differ, on `password`
    for a breached or weak one. Never say which part was wrong.
  - `/auth/login`: `401` "Invalid email, Donor ID or password" (one message for everything).

### Staff side

| Method | Path | Permission | Request | Response |
|---|---|---|---|---|
| GET | `/donors/:id/portal-access` | donors:read | – | `DonorPortalAccess` |
| POST | `/donors/:id/portal-access/code` | donors:write + owns the donor | – | 201 `DonorAccessCodeIssued` (`{ donorCode, fullName, code, expiresAt, resetsExistingAccount }`), **shown once** |
| POST | `/donors/:id/portal-access/code/revoke` | donors:write + owns | – | 204 |
| GET | `/donor-link-requests?status=pending&limit=20&cursor=` | donors:write | `DonorLinkRequestListQuery` (`status`: pending, confirmed, rejected, cancelled, all) | `Paginated<DonorLinkRequest>` |
| POST | `/donor-link-requests/:id/confirm` | donors:write + owns | – | `DonorLinkRequest` |
| POST | `/donor-link-requests/:id/reject` | donors:write + owns | `DonorLinkReject` = `{ note? }` (≤ 500, shown to the donor) | `DonorLinkRequest` |

- **Shared** (`packages/shared/src/donor-access.ts`): `PORTAL_ACCESS_STATUSES`, `DonorPortalAccess`,
  `DonorAccessCodeIssued`, `DonorLinkRequest`, `DONOR_LINK_REQUEST_STATUSES`, `donorLinkRequestListQuerySchema`,
  `donorLinkRejectSchema`.
- **`DonorPortalAccess.canManage`** decides whether the actions show (it already combines `donors:write` and
  ownership). `account.email` is null for those who don't own the record. `code.createdByName` and
  `decidedByName` are null when a super admin acted and the reader is not one: show "—".
- **Errors:** `409` "This request has already been decided" / "This donor record already has a portal account" /
  "This donor's portal account has been deactivated": toast the server's message and refetch. `404` on a request
  out of scope: refetch.
- **Lookups (status labels):** new kinds `portal_access` (none, code_issued, pending, active, inactive),
  `donor_link_status` (pending, confirmed, rejected, cancelled) and `donor_journey_step` (labels come with the
  journey already; you don't need the lookup for those). Use `useLookups()` for the first two, never hard-coded
  wording.
- **Notifications:** new kind `donor_link_request` ("Donor wants portal access"); its `href` is the donor's page,
  already built by the API. Nothing to do unless the bell hard-codes kinds.
- **Donor create/edit:** a duplicate phone now answers `409` with a field error on `phone`:
  "This phone number is already on donor DN-000007 (Name)". The form must show it on the phone field.

## 4. What to build

### Screens and routes

| Route / place | Who sees it | What it shows and does |
|---|---|---|
| `/login?as=donor` (donor sign-in form) | public | One field **"Email or Donor ID"** (`identifier`) instead of Email. Below the form: "Got a setup code from HOPE Club? **Set up your account**" → `/donor/setup`. |
| `/donor/setup` (new, auth layout like `/donor/register`) | public | Step 1: Donor ID + setup code → `setup/check`. Step 2: greets the donor by `fullName`, shows until when the code works, asks **New password** and **Repeat password** → `setup`. Success → `/my`. |
| Donor area `/my` (every donor page) | donor session | Driven by `DonorSession.state`: `needs_phone` → the phone dialog; `pending_confirmation` → the waiting screen; `active` → as today. |
| Phone dialog (inside the donor area) | `needs_phone` | Modal that can't be dismissed (no close button, Escape does nothing; "Sign out" is the only way out). One phone field (`donorPhoneSchema`). Submit → `/me/phone`, then use the returned session. |
| Waiting screen | `pending_confirmation` | Full-page message in the donor shell: HOPE Club is confirming that the record with this number is yours; "Use a different number" → `/me/link-request/cancel`. Announcements still work. |
| Donation card (`/my`) | active | Shows `currentStep.label` (e.g. "Work under way") as a small step indicator. |
| Donation page (`/my/donations/[id]`) | active | **Tracker** of the five `journey.steps` (reached ones with their date, the current one highlighted, later ones muted), and a **History** list of `journey.events`, oldest first, each as a dated line (see Copy). **Completion report** section listing `completionReports` with a download link per project. |
| Donor detail page (`/donors/[id]`) | donors:read | New **"Portal access"** card: status badge (`portal_access` label), account facts (signed in last, sign-in methods, set up with a code, email if present), live code (created, expires, tries left), and for `canManage`: **Give setup code** / **New setup code** (with confirm when an account exists: "This sets a new password for the donor's account and signs them out"), **Cancel code**; the waiting **link requests** with name, email, sign-in method, date, **Confirm** / **Reject** (reject asks for an optional note shown to the donor). |
| Code dialog | after giving a code | Shows Donor ID and the code large and copyable, expiry date, and a ready-to-send message (copy button): "Your HOPE Club donor ID is DN-000123 and your setup code is ABCD-EFGH. Open <portal>/donor/setup to choose your password. The code works once, until <date>." Warns it won't be shown again. Closing it cannot reopen the code. |
| `/donors/link-requests` (new) | donors:write | List of link requests (default: waiting), filter by status, 20-row keyset grid like other lists; each row links to the donor page where it's decided. Add an entry point on the Donors list header ("Portal requests", with the waiting count from the first page when there are any). |

### Behaviour, step by step

1. **Fix the build first.** The shared contract changed, so `front-end` typecheck fails today in
   `features/donor-auth/components/donor-login-form.tsx` (field `email` → `identifier`) and `src/test/lookups.ts`
   (the three new status kinds need fixture entries), and one unit test fails:
   `donor-auth.test.tsx` › "offers to send the confirmation link again when the address is not confirmed yet"
   (the resend action reads the old `email` field; it should use `identifier` when it holds an email. A Donor ID
   account never gets `email-not-verified`). Fix these before anything else. 258 of 259 front-end tests pass
   on 16 Dec 2026 before your changes.
2. Sign-in: the field accepts either an email or a Donor ID; the shared schema validates both. Don't decide in the
   UI which it is beyond what the schema does.
3. `/donor/setup`: normalise nothing yourself beyond what the schemas do (they accept `dn-123`, `abcd efgh`,
   lower case). Format the code input to `XXXX-XXXX` as the donor types if you like; send the raw text.
4. After `setup`, the response sets donor cookies: go to `/my` exactly as after verify-email.
5. The donor area reads `/me` (already does); route the three states as above. A `403 donor-not-linked` from
   a data query → invalidate the session query.
6. After `/me/phone` or cancel, replace the session in the cache with the response, then the donations queries
   load as usual.
7. Staff card: after give/new/cancel code, confirm or reject, refetch `portal-access` and the requests list.
   The issued code lives only in the dialog's component state, never in the query cache.

### States to cover

Loading (skeleton), empty (no account and no code: "No portal access yet"), error, no permission (card read-only:
no buttons when `!canManage`), own-records role, read-only impersonation view (no buttons), phone width (360 px),
dark theme. Donor journey with no allocation yet (three muted steps), with a cancelled project (steps simply not
reached), with several projects.

### Copy

- Phone dialog title: **"Add your phone number"**. Body: "We use it to find your donations. Use the number you gave
  HOPE Club when you donated." Button: **"Continue"**.
- Waiting screen: **"We're confirming your record"**. "A donor record with this phone number already exists.
  HOPE Club will confirm it's yours; this usually takes a day or two. You'll see your donations here once it's
  confirmed." Action: **"Use a different number"**.
- Rejected (in the phone dialog, above the field): "HOPE Club couldn't confirm the record for the number you gave."
  + staff's note when present + "Please contact HOPE Club, or enter another number."
- Setup page title: **"Set up your donor account"**; step 1 button **"Continue"**; step 2 title "Welcome,
  {fullName}", button **"Create password"**.
- Journey event lines (examples): "Donation of PKR 100,000 received" · "Payment of PKR 40,000 received
  (Bank transfer)" · "Receipt HC-2026-000123 issued" · "PKR 60,000 assigned to Village well" · "Village well:
  In progress" (status label from the event) · "3 photos added — Village well (After)" · "Completion report
  CR-000045 ready". Money through the existing money formatter, never floats.
- Staff card title **"Portal access"**; buttons **"Give setup code"**, **"New setup code"**, **"Cancel code"**,
  **"Confirm"**, **"Reject"**.

## 5. Acceptance criteria

- [ ] AC1 Front-end typecheck, lint and tests pass again after the contract change (step 1).
- [ ] AC2 A donor signs in with an email **or** a Donor ID in one field; errors show the server's single message.
- [ ] AC3 `/donor/setup` takes Donor ID + code, then new + repeated password, signs the donor in and lands on `/my`;
      every refusal shows one message on the code field.
- [ ] AC4 A donor session in `needs_phone` sees only the non-dismissable phone dialog (and sign-out);
      server field errors (incl. the five 409 slugs) show on the phone field.
- [ ] AC5 `pending_confirmation` shows the waiting screen; "Use a different number" returns to the phone dialog;
      a rejection shows staff's note.
- [ ] AC6 Donation cards show the current step; the donation page shows the five-step tracker and the dated
      history; event wording comes from the API's labels where the API gives them.
- [ ] AC7 Completed projects with a report show a download link for the donors' copy.
- [ ] AC8 The donor page shows the Portal access card; owners with `donors:write` can give, renew and cancel a code
      and confirm or reject requests; others see the card read-only; the code is shown once with a copyable message.
- [ ] AC9 `/donors/link-requests` lists requests (20-row keyset, status filter) and is reachable from the Donors list.
- [ ] AC10 The donor form shows the duplicate-phone 409 message on the phone field.
- [ ] Typecheck, lint and front-end tests pass; counts in the report.
- [ ] Unit tests for: the login form with a Donor ID; the setup form (both steps, mismatch, refusal); the donor
      area's three states; the phone dialog errors; the journey tracker and history rendering (each event type);
      the Portal access card (with and without `canManage`, code dialog); the link-requests list.
- [ ] Browser test `e2e/donor-identity.spec.ts`: setup with the seeded code then sign in with the Donor ID; phone
      step for a new donor (new record) and for the staff-added number (waiting screen; staff confirm from the
      donor page; the donor then sees their donations). New screens (`/donor/setup`, `/donors/link-requests`, the
      phone dialog, the waiting screen) added to the scan in `03-screens.spec.ts`.
- [ ] `hope-erp/docs/01-frontend.md` "as built" updated.

## 6. Out of scope

- Changing a donor's phone number from the donor portal (the API refuses it on purpose: "contact HOPE Club").
- Any email or SMS sending of setup codes (staff pass them on themselves).
- A staff screen for all donor accounts (backlog item, not this handoff).
- Notifications to donors.

## 7. Pointers

- Seed data for browser tests (`backend/scripts/e2e-api.ts`, written to the usual users file; every account
  uses the shared `password`):
  - `donor`: active and linked (as before, now with a phone number).
  - `donorNeedsPhone`: confirmed, not linked; `phone` is a number nobody has (typing it creates the record).
  - `donorLinkTarget`: a staff-added record (no account): `donorCode`, `donorId`, `phone`. `donorNeedsPhone`
    typing this number gets the waiting screen instead. Use one or the other in a run, not both.
  - `donorSetup`: a record with a live code: `donorCode`, `setupCode`.
- Forms and auth layout: `features/donor-auth/components/donor-account-forms.tsx`, `donor-login-form.tsx`,
  `app/(auth)/donor/register`.
- Donor area: `features/donor-portal/components/donor-shell.tsx`, `donor-parts.tsx`, `app/(donor)/my`.
- Donor page: `features/donors/components/donor-detail-view.tsx`, `donor-timeline.tsx` (dated list pattern),
  `donor-form-sheet.tsx` (field errors from the server).
- Receipt download link pattern: the donation page's receipts section.
- API details: `hope-erp/docs/02-backend.md`, "Donor identity" section; behaviour: `README.md`, "Donor portal".

---

## Codex report

**Date** 2026-12-16 · **Done, in review**

### Summary
Donors can sign in by email or Donor ID, use a staff setup code, supply their number and see the result of staff review. Linked donors see a tracker, dated history and available donor report downloads. Staff can manage access from donor detail and browse requests from Donors.

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|
| AC1 | Yes | Restored typecheck first. Donor login, resend and the three lookup fixtures are updated. Final checks below. |
| AC2 | Yes | Donor auth tests cover both identifiers, generic refusal, throttling and email-only resend. |
| AC3 | Partly verified | Setup tests cover both submissions, mismatch, raw input and refusal at either step. Cookie sign-in and redirect need the browser run. |
| AC4 | Yes | Gate tests cover Escape, sign-out, field-level 422, all five 409s including phone-shared, 429 and refresh. No donation fetch before activation, even by direct URL. |
| AC5 | Yes | Gate tests cover waiting, cancellation, rejection note, active reads and rechecking /me on donor-not-linked. |
| AC6 | Yes | Card, five steps, current marker, unreached steps and all seven event types tested, including multiple projects and a cancelled status. |
| AC7 | Partly verified | Tested the donor-only download URL and absence of links without reports. No live PDF download. |
| AC8 | Yes | MSW tests cover canManage, read-only views, copy and close, reset warning, revocation, confirm, reject with note, and 404/409 refresh. |
| AC9 | Yes | MSW tests cover the pending count, links, limit 20, cursor and filter reset. Server checks permission before prefetch. |
| AC10 | Yes | Existing field mapper already handles 409. Tests added for both create and edit. |

### Files changed
Under `front-end/src/` unless otherwise stated, including colocated tests.

- `features/donor-auth/{api.ts,donor-auth.test.tsx,components/donor-login-form.tsx,components/donor-setup-form.tsx,components/donor-setup-form.test.tsx}`, `app/(auth)/donor/{setup,forgot-password}/page.tsx`, `test/lookups.ts`.
- `lib/{donor-auth,donor-client}.ts`, `app/(donor)/my/page.tsx`, `app/(donor)/my/donations/[id]/{page,loading}.tsx`, `features/donor-portal/components/{donor-shell,donor-parts,donor-gate,donor-gate.test,donation-journey,donation-journey.test}.tsx`.
- `app/(portal)/donors/link-requests/{page,loading}.tsx`, `features/donors/{api,search-params}.ts`, `features/donors/components/{donor-detail-view,donors-view,donor-form-sheet.test,portal-access-card,portal-access-card.test,portal-requests-link,portal-requests-view}.tsx`.
- `front-end/e2e/{helpers.ts,03-screens.spec.ts,06-donor-portal.spec.ts,donor-identity.spec.ts}`, `hope-erp/docs/01-frontend.md`, `app_context.md`, this handoff and its index.

### Tests
- `npm.cmd run typecheck -w front-end`, `npm.cmd run typecheck -w packages/shared` and `npm.cmd run lint -w front-end` passed.
- `npm.cmd test -w front-end` passed **288 tests in 43 files**, 29 more tests than the original suite. A targeted invocation initially hit `spawn EPERM`. A temporary in-process config was removed before the final standard run.
- Playwright discovery passed with 30 tests in 7 files. With `E2E_NEW_DONOR=1`, discovery of the identity spec includes the new-record branch. The full `npx.cmd playwright test` and `npm.cmd run test:e2e` both stopped at **Error: spawn EPERM** before any browser test. Docker reported 29.1.3 separately. Automatic approval review disallowed an elevated Playwright run because sandbox approval is disabled. Restored next-env.d.ts.

### Checked in a browser
No browser or visual checks completed. Desktop and 360 px, light and dark, live staff confirmation, setup sign-in, PDF download and axe remain unverified. Added the new screens to 03-screens.spec.ts.

### Deviations from the handoff
- The donor area already reads the session in Server Components. The phone response drives the immediate waiting or phone state, then router.refresh() reloads the server session and eligible data. No second client session cache. The waiting screen rechecks on focus.
- Setup uses a local extension of the check schema for the two empty password fields and raw resolver output so the server receives the typed ID and code. The shared login preprocessor's input is narrowed to DonorLogin for the form. No shared edits.
- Both phone outcomes permanently consume the one unlinked fixture. Run the normal suite for staff confirmation, then on a fresh stack run `$env:E2E_NEW_DONOR="1"` and `npx.cmd playwright test e2e/donor-identity.spec.ts` from front-end using the isolated NEXT_DIST_DIR and next-env backup procedure for both. Clear E2E_NEW_DONOR afterwards. The accessibility scan cancels its waiting request.

### Requests to Claude
Please run both Playwright variants during review in an environment that permits process creation. An additional seeded unlinked account would allow both phone outcomes in one run. This is optional.

### Questions for the owner
None.

### Found along the way
Updated the existing donor card's progress calculation and remaining-amount check to use decimal arithmetic. Only the bounded display percentage becomes a number. The staff bell already follows the API link. Older reports need a donor copy generated by staff as documented by Claude.
