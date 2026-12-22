# FE-016 — Donor portal: a donor records their own donation

| | |
|---|---|
| **Status** | Ready |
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

*Filled in by Codex when the work is done, with the sections of `_TEMPLATE.md`.*
