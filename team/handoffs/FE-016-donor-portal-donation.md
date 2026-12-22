# FE-016 — Donor portal: a donor records their own donation

| | |
|---|---|
| **Status** | Accepted (2026-12-22) |
| **Written by** | Claude Code, 2026-12-22 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | "a donor in its own Portal Account may be able to record a donation as well." |
| **Backend** | Done and tested (`app_context.md` entry 2026-12-22 "Reference number, donor-portal donations, 90-day clean-up: API", migration `0063`) |
| **Depends on** | FE-015 (its donation, payment, proof and review steps) |
| **Size** | S |

## 1. Goal

A donor who is signed in to the donor portal sends a new donation with its payment proof, and sees that it is waiting until staff
confirm it.

## 2. Decisions already made

- **Same check by staff** as the public form: it waits in Donor submissions, and is recorded when staff accept it.
- **No phone number and no personal details:** the account already belongs to a donor.
- Payment proof and reference number are required, with the same rules as FE-015.
- The donor sees their own waiting and rejected submissions. The staff note is never shown.

## 3. API contract

Donor session and donor CSRF token, like the other donor-portal writes. Only for accounts linked to a donor record; others get 403
`donor-not-linked`, as today.

| Method | Path | Request | Response |
|---|---|---|---|
| GET | `/donor-portal/donation-form` | | `DonationForm` |
| POST | `/donor-portal/donation-form/proof-uploads` | `ProofPresign` | 201 `ImagePresigned` |
| POST | `/donor-portal/submissions` | `PortalSubmitInput`, header `Idempotency-Key` | 201 `{ received: true }`; 200 when repeated |
| GET | `/donor-portal/submissions` | | `DonorSubmissionList`: waiting and rejected, newest first |

- **Shared:** `portalSubmitSchema`, `DonorSubmission`, in `packages/shared/src/donation-form.ts`.
- **Errors:** as in FE-015: 422 per field, 409 `reference-already-used` at Reference No., 409 `idempotency-key-reused`, 503 `virus-scan-unavailable` at the upload field, 429.

## 4. What to build

**First, one small correction:** in the dark theme the calendar icon of date fields is almost invisible (seen in the FE-014 and FE-015
screenshots). Look at the `::-webkit-calendar-picker-indicator` rule in `globals.css` together with `color-scheme: dark`. Check one
date field on the public form and one on a staff form, in both themes.

1. **"Record a donation"** button on `/my` (donor home), opening `/my/donations/new`. Not shown before the account is linked.
2. **The form:** the donation, payment, proof and review steps of FE-015, in the donor portal's layout. No token, no phone, no details.
3. **After sending:** "Thank you. We have received your donation details. Our team will check your payment and confirm it. You can
   follow it here." Then back to `/my`, with the new one on top.
4. **On `/my`, above the donations:** the submissions, when there are any. Each shows amount, project, reference no., date of payment
   and a badge: **Waiting for confirmation** or **Not accepted**. For the second: "We could not confirm this payment. Please contact
   our representative." They don't open and don't count in the donor's totals. An accepted one leaves this list and appears as a
   normal donation: refresh both lists when the page gets focus.

Also cover: loading, empty (no section at all), errors, 360 px, dark theme.

## 5. Acceptance criteria

- **AC1** A linked donor sends a donation; it shows as waiting, and doesn't change the totals.
- **AC2** The form can't be sent without a proof and a reference number; a used number shows its message at that field.
- **AC3** A retry uses the same key; nothing typed is lost after an error.
- **AC4** A rejected one shows the text above and never the staff note.
- **AC5** An account that is not linked yet doesn't see the button, and `/my/donations/new` sends it to the phone step.
- **AC6** By keyboard, and in the axe scan, both themes, 1280 and 360 px.
- **AC7** Browser test: a donor sends a donation; staff accept it under Donor submissions; the donor then sees it as a donation.
- **AC8** Typecheck, lint, all unit and all browser tests pass. `01-frontend.md` updated.

## 6. Out of scope

Editing or withdrawing a submission; showing the proof to the donor; notifying the donor; online payment.

## 7. Pointers

- The steps to reuse: `front-end/src/features/donation-form/gift-steps.tsx` (`useGiftSteps`, `DonationStep`, `PaymentStep`, `ReviewStep`).
  Error handling to follow: `public-donation-form.tsx`. Unlike there, these calls need the donor session and its CSRF token.
- `front-end/src/app/(donor)/my/page.tsx`, `front-end/src/features/donor-portal/`, `front-end/e2e/06-donor-portal.spec.ts`.

---

## Codex report

**Date** 2026-12-22

**Status** Done, in review

### Summary
Fixed the date picker icon first. Linked donors can now record a donation at `/my/donations/new`, then see it on `/my` while staff check it. The three steps and upload control are shared with FE-015. The portal uses the donor session and CSRF token, with no public form token or contact questions. Only confirmed donations contribute to totals.

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|
| AC1 | Yes | A linked donor sent a donation and saw Waiting for confirmation. The browser compared the figures before and after sending. |
| AC2 | Yes | The unit and browser tests submit an incomplete payment, then exercise a duplicate reference and correct the number on Payment. |
| AC3 | Yes | MSW checked donor credentials and the same key across a 409, session renewal, failed send and retry. Tests checked the retained draft, a scanner outage, a refused file, field errors, replay and Retry-After. |
| AC4 | Yes | Staff rejected a second submission with a private note. The donor saw Not accepted and the contact message. The note was absent and totals unchanged. |
| AC5 | Yes | The unlinked account had no action and a direct visit returned it to the phone step. Unit tests also check that neither protected read runs while linking. |
| AC6 | Yes | Enter-key navigation, file selection through Playwright, axe and width checks on Donation, Payment, Review, thanks, waiting and rejected states, light and dark at 1280 and 360 px. |
| AC7 | Yes | Staff opened the portal entry in Donor submissions and accepted it. On focus the waiting section disappeared, the donation link appeared and totals updated. |
| AC8 | Yes | Both typechecks, lint, the complete unit and browser suites passed. Updated the front-end spec. |

### Files changed
- Calendar icon in `front-end/src/styles/globals.css`.
- Donor home and form in `front-end/src/app/(donor)/my/page.tsx`, `front-end/src/app/(donor)/my/donations/new/page.tsx` and `front-end/src/app/(donor)/my/donations/new/loading.tsx`.
- Reads, writes and routes in `front-end/src/lib/donor-auth.ts`, `front-end/src/lib/donor-client.ts`, `front-end/src/lib/donor-routes.ts` and `front-end/src/features/donor-portal/api.ts`.
- In `front-end/src/features/donor-portal/components/`, added `donor-donation-form.tsx`, `donor-refresh.tsx`, `donor-submissions.tsx` and `donor-donation-form.test.tsx`. Extended `donor-gate.test.tsx`.
- Browser tests in `front-end/e2e/03-screens.spec.ts`, `front-end/e2e/06-donor-portal.spec.ts` and `front-end/e2e/helpers.ts`.
- `hope-erp/docs/01-frontend.md`, `app_context.md` and this report in `team/handoffs/FE-016-donor-portal-donation.md`.

### Tests
- `npm run typecheck -w front-end`, `npm run typecheck -w packages/shared` and `npm run lint -w front-end` passed.
- `npm test -w front-end -- --maxWorkers=6` passed all 505 tests across 62 files. Nine new tests cover the donor form, submissions and access.
- `npx playwright test --max-failures=1` in `front-end/` with `NEXT_DIST_DIR=.next/e2e` passed all 49 tests in 8.3 minutes.
- `npm run test:perf` in `front-end/` built the production portal. The standard test failed on the 170 kB JavaScript budget for all 13 existing routes, also over budget in FE-015. Reports measured 317.0 kB against 316.3 kB in FE-015. A temporary Playwright test using the same measurement function checked the two donor pages and was then removed. Both exceed the JS budget. All 15 routes met the local LCP and CLS thresholds.

| Route | Gzipped JS (kB) | LCP (ms) | CLS |
|---|---:|---:|---:|
| /my | 298.1 | 44 | 0.001 |
| /my/donations/new | 304.9 | 80 | 0 |
| /dashboard | 310.8 | 100 | 0.001 |
| /donors | 343.6 | 124 | 0 |
| /donations | 345.5 | 48 | 0 |
| /payments | 343.4 | 48 | 0 |
| /projects | 350.6 | 44 | 0 |
| /vendors | 338.9 | 52 | 0 |
| /allocations | 318.9 | 52 | 0 |
| /receipts | 344.6 | 44 | 0 |
| /reports | 317 | 40 | 0 |
| /admin/users | 344.5 | 60 | 0 |
| /admin/lookups | 319.4 | 56 | 0.019 |
| /admin/audit | 339 | 356 | 0 |
| /admin/import | 317.3 | 68 | 0 |

### Checked in a browser
Checked Payment date on the public form and Start date on the staff project form in light and dark before building the portal flow. The temporary date check passed and was removed. Reviewed Chromium screenshots of the portal at 1280 and 360 px in both themes. Tests used disposable accounts and data with intercepted storage uploads. Scanner responses were simulated in unit tests. No live storage, live virus scanner, physical phone or screen reader was tested.

### Deviations from the handoff
None. The thank-you screen uses a **Back to my donations** link so the donor can read the message before loading the latest submissions. The staff decision and donor accessibility checks share a browser test to stay within the sign-in limit.

### Requests to Claude
None.

### Questions for the owner
None.

### Found along the way
The first focused browser run reached acceptance and corrected a duplicate reference, then timed out waiting for the rejection note. The test had matched the list filter **Rejected** before the detail page opened. Changed the selector to the exact **Reject** button and checked the dialog before entering the note.
