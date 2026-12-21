# FE-007 — Project managers add and update, but never remove

| | |
|---|---|
| **Status** | In progress |
| **Written by** | Claude Code, 2026-12-21 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | "We need to allow the project manager to add and update Data: i) Donors ii) Donations iii) Payments iv) Projects v) Reports. As they also will contribute in addition of data. But cannot remove any data." Later the same day: "The Project Manager also be able to issue reciepts of its projects to the its donors." |
| **Backend** | Done and tested (`app_context.md` entry 2026-12-21, migrations `0052` and `0053`) |
| **Depends on** | nothing |
| **Size** | M (1–2 days) |

## 1. Goal

Project managers now hold the permissions to add and update donors, donations, payments and allocations, on top of
projects and reports. The existing screens open up to them by themselves, because they check permissions. This handoff
covers what doesn't follow by itself:
1. hide every "remove" action from people who may edit but not remove;
2. a form to **edit a donation** (nobody has one today);
3. a form to **correct a payment** (new);
4. a form to **change an allocation** (nobody has one today), which for a project manager only goes up.

These forms are for everyone with the permission, Finance and Manager Operations included.

## 2. Decisions already made

- **Payments (owner, 21 Dec):** the date, Paid Via and Transaction ID can be corrected. **The amount can't.** A wrong
  amount is reversed by someone with `payments:reverse` and recorded again.
- **Receipts:** a payment can't be corrected while the donation has an active receipt, because the receipt prints these
  details. It is voided first.
- **Allocations (owner, 21 Dec):** a project manager assigns and increases, and never lowers.
- **Receipts (owner, 21 Dec, added after this handoff was first written):** a project manager issues receipts for the
  donations they see, and previews, downloads, emails and sends them on WhatsApp. They can't void one.
- **Reversals stay as they are:** a project manager can't reverse payments.
- **Data scope is unchanged:** a project manager sees their own donations and donors until a super admin changes the
  role in Admin → Roles.
- **Check permissions, never role names.**

## 3. API contract

Two new permission codes in `PERMISSIONS` (`packages/shared/src/constants.ts`):

| Code | Who has it | Needed for |
|---|---|---|
| `records:remove` | super admin, Manager Operations, Finance | the four `DELETE` routes below, **as well as** the write permission |
| `allocations:reduce` | super admin, Manager Operations, Finance | `PATCH /allocations/:id` with a lower amount |

Project managers gained `donors:write`, `donations:write`, `payments:write`, `allocations:write` and `receipts:issue`.

**Remove routes** (403 `forbidden` without `records:remove`):

| Route | Also needs |
|---|---|
| `DELETE /donors/:id` | `donors:write` |
| `DELETE /projects/:id/beneficiaries/:bid` | `projects:write` |
| `DELETE /projects/:id/images/:imageId` | `projects:write` |
| `DELETE /donations/:id/media/:mediaId` | `donations:write` |

**`PATCH /v1/payments/:id`** (new, `payments:write`)
- Body: `paymentUpdateSchema` (`PaymentUpdate` / `PaymentUpdateInput`): `method?`, `paymentDate?`, `transactionRef?`
  (`null` or `""` clears it). At least one. Sending `amount` is refused with 422.
- 200: `PaymentResult` (`{ payment, donation }`), like reversing.
- 409 `conflict`: the payment is reversed; or the donation has an active receipt (the detail names it); or the
  Transaction ID is already used (this one has `errors[0].path = "transactionRef"`).
- 422 `validation-failed`: a future date (`paymentDate`), or a Paid Via that isn't in the list (`method`).
- 404: not a payment the person can see.
- A payment whose Paid Via has since been switched off can still have its date corrected. Send only the changed fields,
  or the same method: both are accepted.

**`PATCH /v1/donations/:id`** (existing, `donations:write`)
- Body: `donationUpdateSchema`: `campaignId`, `donationDate`, `amount`, `purpose`, `beneficiaryName`, `notes`,
  `paymentMode`, `source`, `referenceCode`, `receivedVia`. `null` clears the optional ones.
- It has no donor, currency or project: those can't be changed here.
- 422 when the amount would go below what is paid or allocated, or when `paymentMode: "full"` doesn't match what is
  paid. Show the API's message on its field.

**`PATCH /v1/allocations/:id`** (existing, `allocations:write`)
- Body: `allocationUpdateSchema` (`{ amount }`, the **new total**, not the difference).
- 403 `forbidden` when lowering without `allocations:reduce`: "You can add money to this allocation, but not lower it".
- 422 when it is more than the donation has left, when increasing on a closed project, or `project-needs-funds` when a
  Funded or Completed project would fall below its estimate.

## 4. What to build

### 4.1 Hide "remove"
Show each of these only with the write permission **and** `records:remove`. Editing beside it stays on the write
permission alone.
- `donors-view.tsx`: "Remove" in the ⋯ menu.
- `donor-detail-view.tsx`: the Remove button and `DeleteDonorDialog`.
- `beneficiaries-card.tsx` and `gallery-card.tsx`: the delete buttons and their confirmations.
- `donation-media-card.tsx`: the delete button and its confirmation.

### 4.2 Edit a donation
- An **Edit** button on the donation page (`donation-detail-view.tsx`) and "Edit" in the ⋯ menu of the Donations grid,
  with `donations:write`.
- A sheet, "Edit donation", with the fields of `donationUpdateSchema`, labelled and ordered as in the New donation form.
  Reuse that form's field components where it is practical.
- Show the donor, currency and project as read-only text, with the hint "To change the project, use Allocations."
- Show, under Amount: "At least <amount>: already paid or allocated", using the larger of `amountPaid` and
  `amountAllocated` (`decimal.js`).
- When the donation has a receipt (`receiptNo`), show a plain notice: "Receipt <no> has already been issued. It doesn't
  change when you edit the donation." Don't block saving: the API allows it.
- Send only what changed. Close without a request when nothing did.

### 4.3 Correct a payment
- "Correct details" in the ⋯ menu of Payments and next to each payment on the donation page, with `payments:write`,
  for payments that aren't reversed.
- A dialog, "Correct payment details": Date of payment, Paid Via, Transaction ID.
- Show the amount as read-only text: "The amount can't be changed. If it is wrong, the payment is reversed and recorded
  again."
- If the payment's Paid Via is no longer in the lookups, still show it as the selected option.
- On the donation page, when `donation.receiptNo` is set, disable the action and say why: "Receipt <no> shows these
  details. Void the receipt first." Without `receipts:void`, end with "Ask someone who can void receipts." instead.
  The Payments grid doesn't know about the receipt: there, show the API's 409 message
  inside the dialog.
- After saving, refresh payments, donations and donors (`invalidateMoney`).

### 4.4 Change an allocation
- "Change amount" on each row of the Allocations card on the project page (`project-detail-view.tsx`), with
  `allocations:write`.
- A dialog with the donor, the current amount and the new total.
- Without `allocations:reduce`: the hint "You can add money, but not lower it", and an inline error for a lower amount
  before sending.
- Hide the action on closed projects for people without `allocations:reduce`: the API refuses an increase there, and
  they can't lower it.
- After saving, refresh the project, its allocations, the unallocated donations and donations.

### 4.5 Receipts for someone who can't void
- The Receipts screen, its menu entry and Issue receipt open up to project managers by themselves (`receipts:issue`).
- Check that the screen reads well with `receipts:issue` but without `receipts:void`: nobody has had that combination
  before. No Void action, no empty menu or column, and no text telling the person to void a receipt themselves.

### 4.6 Wording
- `front-end/src/test/lookups.ts`: update the Project manager description to the new text in migration `0053`.

## 5. Acceptance criteria

- **AC1:** With the project manager's permissions, no "remove" action for a donor, beneficiary, project photo or shared
  photo/video appears anywhere, while Edit and Upload still do. With `records:remove` all of them appear as today.
- **AC2:** A project manager can add a donor, record a donation with a project and a first payment, record another
  payment and issue the receipt, from the screens.
- **AC3:** Edit donation saves only the changed fields, shows the API's field errors on their fields, and refreshes the
  page and the grid.
- **AC4:** Correct payment details saves the date, Paid Via and Transaction ID. The amount isn't editable. Reversed
  payments don't offer it. The receipt case is explained in both places (4.3).
- **AC5:** Change amount works for an increase. Without `allocations:reduce`, a lower amount is refused in the dialog
  without a request.
- **AC6:** A project manager can open Receipts, issue a receipt and use preview, download, email and WhatsApp. They see
  no Void receipt and no Reverse payment.
- **AC7:** In a read-only view of someone else's portal, none of the new actions appears (as for the other write actions).
- **AC8:** Unit tests (MSW) for AC1 and AC3–AC6. A browser test for AC2, plus correcting a payment (before
  the receipt is issued), as the project manager. Reuse the sign-in of `e2e/02-workflow.spec.ts` ("a project manager creates a project…"): at most 4 sign-ins
  per account per run. The new sheet and dialogs are in the accessibility scan (`e2e/03-screens.spec.ts`).
- **AC9:** Typecheck, lint and all front-end unit tests pass. I'll run the browser suite if you can't.

## 6. Out of scope

- Changing which records a role sees, or who can void receipts.
- Moving a donation to another donor, or changing its currency.
- Removing an allocation. The API has no such route.

## 7. Pointers

- Patterns: `reverse-payment-dialog.tsx`, `use-payments.ts` (`invalidateMoney`), `lazy-forms.ts` (load forms on first
  open), `new-donation-sheet.tsx`, `record-payment-dialog.tsx` (`DUPLICATE_REFERENCE_MESSAGE`).
- `updateDonation` already exists in `features/donations/api.ts`; nothing calls it yet.
- `split-dialog.tsx` creates an allocation. A second one from the same donation to the same project is 409: that is what
  "Change amount" is for.
- Backend behaviour in tests: `backend/test/integration/project-manager.test.ts`.

---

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
