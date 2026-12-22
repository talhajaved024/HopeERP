# FE-015 — Public donation form, staff links and Donor submissions

| | |
|---|---|
| **Status** | Ready |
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

*Filled in by Codex when the work is done, with the sections of `_TEMPLATE.md`.*
