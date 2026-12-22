# FE-015 — Public donation form, staff links and Donor submissions

| | |
|---|---|
| **Status** | Accepted (2026-12-22) |
| **Written by** | Claude Code, 2026-12-22 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | "We need to design a form like there's a google form That takes information of Donor like we take in our app and record donor. Then onwards The donation exactly as our donation input form works. And we need to generate a link from our app […] if the phone number is already present then it welocmoes that user with its name and then starts to record the donation process accordingly" |
| **Backend** | Done and tested (`app_context.md` entry 2026-12-22 "Donation form for donors and payment proofs: API", and "Reference number, donor-portal donations, 90-day clean-up: API"; migrations `0062`–`0064`) |
| **Depends on** | FE-014 (its upload field and viewer) |
| **Size** | L |

## 1. Goal

A staff member shares their own link, for example on WhatsApp. The donor enters a phone number, their details if they are new, the
donation and a payment proof. Staff check the entry and accept it, which records donor, donation and payment together.

## 2. Decisions already made

The owner's:

- **Staff check first.** Nothing is recorded until staff press Accept. The donor is told it was received and will be confirmed.
- **Greeting with a partly hidden name:** "Welcome back, Ahmed K." The API sends only that; never ask for or show more.
- **One link per staff member**, reusable. It can be switched off or replaced.
- **The payment proof is required** on this form, and so is the **reference number** printed on it. That number identifies the
  payment: the same one is refused the second time.
- **Rejected submissions are deleted after 90 days**, with their proof.

Claude's:

- **Not on the public form**, because they are for staff: notes, source, reference code, HOPE Club number, campaign, and the choice
  of one project record. Staff add them on the donation afterwards.
- The reference number is the payment's Transaction ID (`payment.transactionRef`). One field, not two; staff forms keep their label.
- **One date:** the date of payment. It also becomes the donation date.
- Staff can't change a submission. They reject it and ask the donor to send it again, or accept it and edit the donation.

## 3. API contract

Types and schemas: `packages/shared/src/donation-form.ts`. Constants: `DONATION_FORM_PATH`, `DONATION_FORM_API`,
`DONATION_FORM_CLOSED`, `DONOR_CHOICE_NEEDED`, `REFERENCE_USED`, `SUBMISSION_RETENTION_DAYS`.

**Public. No session, no CSRF token. The token goes in the body, never in an API address:**

| Method | Path | Request | Response |
|---|---|---|---|
| POST | `/donation-form/open` | `{ token }` | `DonationForm`: the lists. Don't call `/lookups` here |
| POST | `/donation-form/phone` | `{ token, phone }` | `{ registered, greetingName }` |
| POST | `/donation-form/proof-uploads` | `{ token, mimeType, bytes }` | 201 `ImagePresigned` |
| POST | `/donation-form/submissions` | `FormSubmitInput`, header `Idempotency-Key` | 201 `{ received: true }`; 200 when repeated |

**Staff:**

| Method | Path | Permission | Request → response |
|---|---|---|---|
| GET | `/donation-form-link` | donors:write + donations:write | → `DonationFormLink` |
| POST | `/donation-form-link` | same | → 201, a new link; the old one stops |
| POST | `/donation-form-link/close` | same | → `{ link: null }` |
| GET | `/donation-submissions?status=&cursor=` | same | → page of `DonationSubmission`; default `pending`, also `accepted`, `rejected`, `all` |
| GET | `/donation-submissions/:id` | same | → `DonationSubmission` |
| GET | `submissionProofFilePath(id)` | same | → the file, as in FE-014 |
| POST | `/donation-submissions/:id/accept` | same **+ payments:write** | `SubmissionAccept` → `DonationSubmission` |
| POST | `/donation-submissions/:id/reject` | same | `{ note? }` → `DonationSubmission` |

**Errors to handle:**

- 404 `donation-form-closed` on any public call: the link stopped working. Replace the form with the closed page.
- 422 on submit: paths are the form's fields (`donor.fullName`, `paymentMode`, `payment.paymentDate`, `proofKey` …).
- 429 on any public call: "Too many tries. Please wait a few minutes." Respect `Retry-After`, keep what was typed.
- 503 `virus-scan-unavailable` on submit, and on the staff's New donation and Add proof: PDFs are scanned for viruses, and the scanner
  doesn't answer. It has `errors[]` with the upload field's path, like a 422: show that message at the upload field, not in a toast. An
  infected or protected PDF is an ordinary 422 there. After a 422 the donor chooses another file (the upload is gone).
- 409 `reference-already-used` (`REFERENCE_USED`) on submit: go to the payment step and show the message at Reference No.
- 409 `idempotency-key-reused` on submit: a changed form was sent with a used key. Say the first version was already received.
- 409 `donor-choice-needed` on accept: show `detail` and let staff choose (step 5 below).
- 409 `possible-duplicate` on accept: the dialog of FE-012. "Save anyway" sends the same body without `warnIfDuplicate`.
- Other 409 on accept: a colleague decided it already, or the Transaction ID is already recorded. Show `detail` and reload.
- 422 on accept, for example a payment method that was switched off since: show the message.

**Labels:** status kind `submission_status`. **Notification** `donation_submitted` opens `/donations/submissions/:id`.

## 4. What to build

### First: one correction to the FE-014 viewer

`ProofFile` in `proof-viewer.tsx`, which Donor submissions reuses: when `navigator.pdfViewerEnabled === false` (many phones), don't
render the iframe and don't start the 30-second timer. Show only "This device can't show a PDF here. Open it in a new tab." with the
Open in a new tab button. Today that hint can turn into "Couldn't display this payment proof" although the file is fine. Add a unit
test that waits past the 30 seconds.

### Screens

| Route | Who | What |
|---|---|---|
| `/give/[token]` | anyone | The form. Add `/give` to `PUBLIC_PATHS` in `src/proxy.ts`. `noindex`; `Referrer-Policy: no-referrer` on this page, because the address is the credential |
| `/donations/submissions` | donors:write + donations:write | "Donor submissions": the person's link at the top, the list below. Sidebar entry after Donations |
| `/donations/submissions/[id]` | same | One submission with its proof, Accept and Reject |

### The public form

Phone first: most donors open it from WhatsApp. HOPE Club logo, large fields, no staff navigation, one step at a time with Back.

1. **Phone number.** Hint: "With or without the country code, like 0300 1234567 or +92 300 1234567." Check it as the donor types,
   once it is a plausible number and typing has paused (about 600 ms), and ignore late answers to an older number. The API allows 20
   checks per 15 minutes per address, so never check on every key.
2. **Registered:** "Welcome back, Ahmed K." (without a name when `greetingName` is null), then straight to the donation.
   **Not registered:** full name (required), gender, email, city, country, as on the staff donor form. If the donor goes back and
   changes the number, check again and drop the greeting.
3. **Donation:** amount, project, project type (`projectTypesFor`), purpose, given on behalf of. **Payment:** full or installment,
   paid via, amount paid (equal to the amount and locked for full), date. **Payment proof**, required. **Reference No.**, required,
   beside the proof; hint: "The reference or transaction number printed on your payment receipt."
4. **Review and send.** One `Idempotency-Key` per opened form; keep it for retries.
5. **Done:**
   > **Thank you. We have received your donation details.**
   > Our team will check your payment and confirm it.
   > You can follow your donation in the donor portal at hope.brandmatrix.net: choose the **Donor** tab. If you don't have an active
   > donor account, ask our representative for one.

   Link to `/login?as=donor`. A "Send another donation" button starts again with a new key.

**Closed link:** "This link is no longer active. Please ask our representative for a new one."

Never store what the donor typed in `localStorage`, `sessionStorage` or the address. A signed-in staff member can open the form too.

### Donor submissions

1. **Your link:** the address, **Copy**, **Share on WhatsApp** (`https://wa.me/?text=…`, opened by the user), **New link** (confirm:
   "The old link stops working at once. Donors who have it will need the new one.") and **Switch off** (confirm). With no link:
   **Create my link**.
2. **List:** tabs Waiting, Accepted, Rejected, All. Donor (typed name, else the match's name, else the phone number), amount, project,
   paid via, reference no., date sent, representative, status. The amount opens the proof, as in FE-014. Mark the ones from a donor's
   own account (`channel: "portal"`) "Donor portal": those have no typed details, and `matches` holds the donor (`by: "account"`).
   With no `representative`: "Not assigned"; on the detail page add "It will belong to whoever accepts it."
3. **Detail:** what the donor typed, beside the proof. Say what Accept will do: "New donor" when `matches` is empty, or "Registered
   donor DN-000123, Ahmed Khan" with a link.
4. **Accept:** send `warnIfDuplicate: true` first. Hide it without `payments:write` and say why. When accepted, link to the donation.
5. **Several matches by phone, or a match by email only:** staff choose before accepting. Several by phone: pick one (`donorId`).
   Email only: "Same person" (`donorId`) or "Someone else: add without the email address" (`withoutEmail: true`).
6. **Reject:** optional note for staff. Dialog text: "Nothing will be recorded. The donor is not told automatically. This form and its
   proof are deleted after 90 days." (A donor who sent it from the portal sees "Not accepted" there, without the note.)

Also cover: loading, empty, errors, a read-only view (no buttons), 360 px, dark theme.

## 5. Acceptance criteria

- **AC1** A new donor and a registered donor can both finish the form on a 360 px screen; the registered one gives no details again.
- **AC2** The phone check runs while typing, but not on every key; a late answer never replaces a newer one.
- **AC3** The form can't be sent without a proof and a reference number. A number that was already used shows its message at that field. A refused or failed send loses nothing typed, and a retry uses the same key.
- **AC4** The final page has the donor-portal message above.
- **AC5** Closed links and 429 show their messages. A donor never sees a technical error.
- **AC6** Staff can create, copy, share, replace and switch off their own link.
- **AC7** Accept, reject, donor choice and possible duplicate work as in §4, and an accepted submission links to its donation.
- **AC8** Permissions: nobody without donors:write and donations:write sees the screens; Accept needs payments:write.
- **AC9** Nothing typed on the public form reaches browser storage or the address bar.
- **AC10** By keyboard, and in the axe scan: every step of the form and both staff screens, both themes, 1280 and 360 px.
- **AC11** Browser test: a project manager creates a link; a signed-out visitor sends the form as a new donor; the project manager
  accepts it and opens the donation and its proof; the same phone number, typed differently, is then greeted and sent again.
- **AC12** Typecheck, lint, all unit and all browser tests pass. `01-frontend.md` updated.

## 6. Out of scope

Editing a submission; messaging the donor when it is accepted or rejected; creating a donor-portal account from the form; sending from the donor portal (FE-016, but
build the donation, payment and review steps so that it can reuse them); an Urdu
version; online payment.

## 7. Pointers

- `front-end/src/features/donations/components/donation-fields.tsx` and `donation-project-fields.tsx`; the donor form in
  `features/donors/components/donor-form-sheet.tsx`. Reuse the fields where they fit; the public page must not load staff-only code.
- Public pages to copy from: `front-end/src/app/(auth)/donor/setup`. Accept and reject: `/donors/link-requests`.
- `front-end/src/features/use-duplicate-warning.tsx`.
- In browser tests every visitor shares one address: at most 10 sent forms and 20 uploads per hour, and 20 phone checks per 15
  minutes, for the whole run.

---

## Codex report

**Date** 2026-12-22

**Status** Done, in review

### Summary
The first change fixes the PDF fallback in FE-014. Staff can now share their own donation form, review submissions from links and donor accounts, and accept or reject each one. Visitors enter a phone number, add personal details only if needed and send a donation with a required payment proof and Reference No. The donation, payment and review steps are reusable. No donor portal screens changed.

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|
| AC1 | Yes | A signed-out visitor completed both paths at 360 px. A differently formatted version of the same number got a masked greeting and skipped details. |
| AC2 | Yes | The phone test pauses for 599 ms, changes the number while a reply is outstanding, then releases the old reply last. Back and an edit drop the greeting. |
| AC3 | Yes | Required fields, a real 409 on the disposable API, reference correction, proof retry, 422, service failure and retries with the same key. The second form uses a fresh key. |
| AC4 | Yes | The browser reached the thank-you screen twice and checked the donor sign-in link. |
| AC5 | Yes | Component tests closed the link on each of the four calls, delayed requests after 429, suppressed a diagnostic and explained a previously received version. |
| AC6 | Yes | The project manager created a link. The component test checked Copy, the encoded WhatsApp address, replacement and switch-off with confirmation. |
| AC7 | Yes | Staff opened the proof, accepted, followed the donation link and reopened its proof. Component tests covered rejection, portal accounts, multiple phone matches, both email choices, Save anyway, 422 and a colleague deciding first. |
| AC8 | Yes | The server and navigation use the same two permissions. Tests covered each permission missing, read-only views and the separate permission to record payments. |
| AC9 | Yes | The visitor’s address did not change and web storage contained none of the sample name, phone or references. Public requests omitted session credentials and CSRF. Checked the no-referrer response, noindex metadata and public access while signed in. |
| AC10 | Yes | Keyboard checks and axe at 1280 and 360 px in light and dark on every public step, confirmation, staff list, proof dialog, detail and rejection. Also checked for page overflow and the sidebar footer at 720 px height. |
| AC11 | Yes | The new journey in `03-screens.spec.ts` uses separate project manager and signed-out contexts. It checks both sends, acceptance, proof ownership, and refusal of a reference after changing its case and spacing. |
| AC12 | Yes | Front-end and shared typechecks, lint, 496 unit tests and 48 browser tests passed. The screen and test notes are in `01-frontend.md`. |

### Files changed
- Under `front-end/src/app/` — `give/[token]/page.tsx`, and under `(portal)/donations/submissions/` — `require-access.ts`, `page.tsx`, `loading.tsx`, `[id]/page.tsx`, `[id]/loading.tsx`.
- Under `front-end/src/features/donation-form/` — `public-donation-form.tsx`, `gift-steps.tsx` and `public-donation-form.test.tsx`.
- Under `front-end/src/features/submissions/` — `access.ts`, `api.ts`, `search-params.ts`, `form-link.tsx`, `submissions-view.tsx`, `submission-detail.tsx`, `submission-proof.tsx`, `reject-dialog.tsx` and `submissions.test.tsx`.
- Under `front-end/src/features/` — `lazy-forms.ts`, `use-duplicate-warning.tsx`, `payment-proofs/proof-viewer.tsx` and `payment-proofs/payment-proofs.test.tsx`.
- Scanner responses in `front-end/src/features/payment-proofs/proof-upload.tsx`, `front-end/src/features/payment-proofs/add-proof-dialog.tsx`, `front-end/src/features/donations/components/new-donation-sheet.tsx` and the public form above.
- Under `front-end/src/` — `proxy.ts`, `lib/bff-client.ts`, `components/own-records-hint.tsx`, and under `components/shell/` — `nav.ts`, `sidebar.tsx`, `shortcuts.tsx`, `shortcuts-help.tsx`, `command-palette.tsx`.
- Under `front-end/e2e/` — `01-auth.spec.ts`, `02-workflow.spec.ts` and `03-screens.spec.ts`.
- `hope-erp/docs/01-frontend.md`, `app_context.md` and this report.

### Tests
- First ran `npm test -w front-end -- payment-proofs.test.tsx`. All 14 passed. The new test advances 31 seconds and checks the absence of both the iframe and timer on an unsupported device.
- `npm run typecheck -w front-end`, `npm run typecheck -w packages/shared` and `npm run lint -w front-end` passed.
- `npm test -w front-end -- --maxWorkers=6` passed 496/496 tests in 61 files. The 24 new tests cover 12 public form cases, nine staff cases, the PDF fallback and two staff scanner outages.
- All three forms were tested with a 503 `virus-scan-unavailable` whose field message differs from the title. Each shows the message at the upload field and preserves the key for another save. A 422 invalidates the file and offers replacement instead of retrying the discarded upload. New donation still allows removal of the optional proof. The public test checks that the reference survives replacement.
- `npx playwright test --max-failures=1` in `front-end/` with `NEXT_DIST_DIR=.next/e2e` passed all 48 tests in 8.3 minutes. After the validation and scanner changes, reran the expanded viewer-access test in `01-auth.spec.ts` and the full FE-015 journey in `03-screens.spec.ts`. Both passed. Browser tests do not run ClamAV.

- `npm run test:perf` in `front-end/` built the production bundle. The standard budget test failed on JavaScript for all 13 existing routes, also over budget in FE-014. Donations grew from 345.1 to 345.5 kB. A temporary local Playwright test using the same measurement function created a disposable link and submission to measure all three new pages, then was removed. Those pages also exceed 170 kB. All 16 measurements passed the local paint and layout-shift thresholds.

| Route | Gzipped JS (kB) | LCP (ms) | CLS |
|---|---:|---:|---:|
| /give/[token] | 281.9 | 148 | 0 |
| /donations/submissions | 340.9 | 52 | 0.014 |
| /donations/submissions/[id] | 321.6 | 368 | 0.018 |
| /dashboard | 310.8 | 92 | 0.001 |
| /donors | 343.6 | 64 | 0 |
| /donations | 345.5 | 52 | 0 |
| /payments | 343.4 | 44 | 0 |
| /projects | 350.6 | 372 | 0 |
| /vendors | 338.9 | 44 | 0 |
| /allocations | 318.9 | 48 | 0 |
| /receipts | 344.6 | 40 | 0 |
| /reports | 316.3 | 40 | 0 |
| /admin/users | 344.5 | 52 | 0 |
| /admin/lookups | 319.4 | 44 | 0.019 |
| /admin/audit | 339.0 | 56 | 0 |
| /admin/import | 317.3 | 56 | 0 |

### Checked in a browser
Reviewed screenshots of the public form, thank-you page, list and staff review in the light and dark themes at desktop and phone widths. Used synthetic data, a disposable database and intercepted storage PUTs. No live files, production writes, physical phone or screen reader. Checked the WhatsApp destination without sending a message.

### Deviations from the handoff
The project manager journey and accessibility scans share one browser test to stay within the sign-in and public form limits. The phone check runs automatically. Continue moves to details or straight to Donation so a pause while typing cannot move the donor to another screen. Currency defaults to PKR and can be changed as on New donation. The existing notification bell already follows the submission URL returned by the API.

### Requests to Claude
None.

### Questions for the owner
None.

### Found along the way
The first browser attempts exposed two test context setup errors and a field error that disappeared when Payment remounted. Each step now subscribes to its own form state and the form focuses refused fields after they mount. The browser checks the actual duplicate message and a successful correction. The existing PDF checks now cover both browser capabilities. Reviewing the screenshots also showed stale messages after correcting required fields. Each invalid field is now rechecked on edit.

One component run passed 19 of 20 tests because the project selector expected a space before the Optional marker. Fixed the selector and reran all 20 successfully before adding the scanner tests.
