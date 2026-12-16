# FE-003 — Send a receipt to the donor on WhatsApp

| | |
|---|---|
| **Status** | Accepted (2026-12-16) |
| **Written by** | Claude Code, 2026-12-16 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | "when the reciept is generated we have currently the option of send it via email we need to add a whatsapp icon and a new option for sending it to the donor by fetching his phone number along with the country code … it may contain the reciept pdf and user can also adda caption along with it. and then send button to send." |
| **Backend** | Done and tested (`app_context.md` entry 2026-12-16 "Receipts on WhatsApp") |
| **Depends on** | Nothing |
| **Size** | M (a day) |

## 1. Goal

Staff can send a receipt's PDF to the donor on WhatsApp, with a message they can edit. It's offered
beside "Email to donor" in each receipt's menu, and straight after a new receipt's PDF is ready. The
send window shows who it goes to, the PDF, the message and the state of the club's WhatsApp number,
then sends with one button.

## 2. Decisions already made

Owner's rules (16 Dec 2026). Don't reopen these:
- **Always the donor's number on file.** There is no number field. To use another number, staff edit
  the donor's phone first. The API converts the number to WhatsApp form (0300 1234567 →
  923001234567) and returns it ready to show.
- **Masked for staff who didn't add the donor:** the API returns `+92 300 ••• 4567` and
  `masked: true`. Show exactly what the API gives; never try to reveal or rebuild a number.
- **Where it's offered:** each receipt's ⋯ menu, and an action on the "receipt is ready" toast after
  issuing.

Design decisions (Claude):
- **Permission:** the same as emailing, `receipts:issue`, with the same records (data scope). It's
  hidden in a read-only view, exactly as "Email to donor" is.
- **Voided receipts and receipts whose PDF isn't ready can't be sent.** The API refuses them, and the
  preview says why.
- **Sending is synchronous.** The POST answers 200 when WhatsApp has accepted the message, or a
  problem. It takes a few seconds, at most about 25. There is no job to poll.
- **`sendId` makes retries safe:**
  - Make one with `crypto.randomUUID()` when the window opens, and reuse it for every retry of that
    send. The service sends at most one message per `sendId`.
  - Make a new one only after success (if they send again), after `whatsapp-failed`, and after
    `whatsapp-unconfirmed` when staff choose to send again.
- **WhatsApp does not change the receipt's status** (issued/emailed is about email). The receipt gets
  `whatsappSentAt` instead.
- **No new dependency.** lucide has no WhatsApp logo, so add a small inline SVG component (e.g.
  `src/components/icons/whatsapp-icon.tsx`, `aria-hidden`, `currentColor` or WhatsApp green
  `#25D366` on the icon only). It must load nothing from outside the portal.

## 3. API contract

| Method | Path (`/v1/…`, call through `/bff/…`) | Permission | Request | Response |
|---|---|---|---|---|
| GET | `/receipts/:id/whatsapp` | receipts:issue | — | `ReceiptWhatsappPreview` (no-store) |
| POST | `/receipts/:id/whatsapp` | receipts:issue | `ReceiptWhatsappSendInput` `{sendId, caption}` | 200 `ReceiptWhatsappSent` `{receiptId, to, sentAt}` |
| GET | `/receipts`, `/receipts/:id` | receipts:issue | | `Receipt` now also has `donorHasPhone: boolean` and `whatsappSentAt: string \| null` |

- **Shared types and schemas** are in `packages/shared/src/receipts.ts`:
  - `receiptWhatsappSendSchema` (caption trimmed, at most `WHATSAPP_CAPTION_MAX` = 1024 characters,
    may be empty);
  - `ReceiptWhatsappPreview`, `ReceiptWhatsappBlocker`, `ReceiptWhatsappSent`.
  - The comment block above them lists every error and what to do about it.
- **`ReceiptWhatsappPreview`:**
  - `to`: what to show, or null if the donor has no usable number. `masked` says whether it's masked.
  - `caption`: the suggested message, which staff may edit. `fileName`: e.g. `RCPT-2026-000184.pdf`.
  - `lastSentAt`.
  - `blocker`: `null`, `"not-configured"`, `"no-phone"`, `"voided"` or `"pdf-pending"`.
  - `service`: `{ready, peopleRemaining, resetAt}`, or null when unknown. Unknown doesn't block
    sending.
- **Errors of the POST** (slug → what to show):
  - `409 conflict`: voided, or PDF still generating. Show the detail, and refetch the preview.
  - `422 validation-failed`: on the caption field (`applyProblemToForm`).
  - `422 whatsapp-no-phone`: the donor has no usable number. Show the detail; Send stays disabled.
  - `422 whatsapp-rejected`: WhatsApp refused the number or the message. The detail says why; show it.
  - `503 whatsapp-not-configured`: "WhatsApp sending isn't set up …". Send stays disabled.
  - `503 whatsapp-not-connected`: the number is offline. Show it with the `Retry-After` wait; keep the
    `sendId`.
  - `429 whatsapp-limit`: the daily limit is reached. Show it with the `Retry-After` wait, e.g. "Try
    again in 2 minutes"; keep the `sendId`.
  - `409 whatsapp-in-progress`: still sending. Retry after `Retry-After` with the **same** `sendId`
    (automatically once is fine).
  - `504 whatsapp-timeout`: no answer in time. Offer "Try again" with the **same** `sendId`; it is
    never sent twice.
  - `502 whatsapp-failed`: nothing was sent. Offer "Try again" with a **new** `sendId`.
  - `502 whatsapp-unconfirmed`: it may have arrived. Say so clearly, and offer "Send again anyway"
    with a **new** `sendId`.
  - `404`: out of scope, as everywhere.
- **Permissions and data scope:** `receipts:issue` (super_admin, admin, finance). "Own records" roles
  only see their own donations' receipts, as today. Not offered in a read-only (view-as) view.

## 4. What to build

### Screens and places

| Place | Who sees it | What it shows and does |
|---|---|---|
| Receipts list, row ⋯ menu (`receipts-view.tsx`) | receipts:issue, not read-only | New item **Send on WhatsApp** (WhatsApp icon), right after "Email to donor". It becomes **Send on WhatsApp again** when `whatsappSentAt` is set. It is disabled when the receipt is voided, the PDF isn't ready, or `!donorHasPhone`; the reason shows in a tooltip or hint, as the email item does today. |
| Receipts list, row | everyone who sees the list | A small WhatsApp mark with "Sent on WhatsApp · <date time>" (tooltip, or a second line in the status cell) when `whatsappSentAt` is set. Keep it compact and readable at 360 px. |
| Issue receipt → PDF ready toast (`use-receipts.ts`) | the person who issued it | When the PDF job finishes, the success toast has an action, **Send on WhatsApp**, that opens the send window for that receipt. |
| **Send window** (new dialog, lazy-loaded through `features/lazy-forms.ts` like the other receipt dialogs) | as above | See below. |

### The send window, step by step

1. When it opens, make a `sendId` and load `GET /receipts/:id/whatsapp`. Show a skeleton while it
   loads and a retry on error.
2. **Header:** WhatsApp icon, then "Send receipt on WhatsApp", then the receipt number and donor
   (name and Donor ID).
3. **To:** the `to` value, in tabular figures. If `masked`, add the hint "Only part of the number is
   shown because you didn't add this donor."
4. **Attachment:** a file chip (PDF icon, `fileName`, "PDF"). Optionally a "Preview" link that opens
   the existing receipt preview; don't stack two modal dialogs if that's awkward.
5. **Message:** a textarea prefilled with `caption`, with a live counter "n / 1024" and a "Use the
   suggested message" reset when it has been edited. An empty message is allowed: it sends the PDF
   alone.
6. **Status line (`service`):**
   - `ready: true` → "WhatsApp connected · {peopleRemaining} people left today". When
     `peopleRemaining` is 0, warn that sending will be refused until `resetAt`.
   - `ready: false` → a warning: the club's WhatsApp number is offline, so sending will fail until it
     reconnects.
   - `null` → show nothing.
7. **Already sent:** if `lastSentAt` is set, a notice: "Sent on WhatsApp on <date, time>. Sending
   again sends another message."
8. **Blockers:** when `blocker` is set, show a `FormAlert` and disable **Send**:
   - `not-configured`: "WhatsApp sending isn't set up yet. Ask an administrator."
   - `no-phone`: "This donor has no WhatsApp number on file. Add their phone number, with the
     country code if it isn't Pakistani, on the donor's page." Link to the donor's page.
   - `voided`: "This receipt has been voided and can't be sent."
   - `pdf-pending`: "The receipt PDF is still being generated." Refetch every few seconds until it
     clears.
9. **Send** (primary button, WhatsApp icon): POST `{sendId, caption}`. While sending, show
   "Sending…" and disable the form; it can take up to about 25 seconds. Closing the window doesn't
   cancel the send.
10. **Success:** close the window, show the toast "{receiptNo} sent on WhatsApp to {to}", and refresh
    the receipts list so `whatsappSentAt` shows.
11. **Errors:** inline in the window, as in §3. Keep the message the staff member typed.

### States to cover

- Loading, load error, each blocker, service offline, 0 people left, already sent, masked number.
- Each POST error above.
- Phone width (360 px): the window becomes full width and the textarea stays usable.
- Dark theme.
- Keyboard: focus starts in the message; Enter in the textarea is a new line, not "send".

### Copy

Use the wording above. Buttons: **Send on WhatsApp**, **Cancel**, **Try again**, **Send again
anyway**. Never write a number other than the API's `to`.

## 5. Acceptance criteria

- [ ] AC1 "Send on WhatsApp" appears in a receipt's menu after "Email to donor", only with
      `receipts:issue` and not in a read-only view. It is disabled with a reason for voided receipts,
      receipts whose PDF is pending, and donors without a phone.
- [ ] AC2 The send window shows the number exactly as the API returns it (masked or not), the PDF
      name, the editable suggested message with a 1024 counter, the service state and any blocker.
      Send is disabled while blocked.
- [ ] AC3 Sending posts `{sendId, caption}`. Retries after `whatsapp-timeout`, `whatsapp-in-progress`,
      `whatsapp-limit` and `whatsapp-not-connected` reuse the `sendId`. After success,
      `whatsapp-failed` or `whatsapp-unconfirmed` a new one is used. Unit-tested.
- [ ] AC4 Every error slug in §3 shows its own clear message, with the wait from `Retry-After` where
      given. The typed message is kept.
- [ ] AC5 On success the window closes, a toast names the receipt and the (masked) number, and the
      row shows "Sent on WhatsApp".
- [ ] AC6 After issuing, the "ready" toast offers **Send on WhatsApp**, which opens the window for
      that receipt.
- [ ] AC7 The WhatsApp icon is a local inline SVG. No new dependency, nothing loaded from outside.
- [ ] Typecheck, lint and front-end tests pass; give the counts in your report.
- [ ] Unit tests (Vitest + MSW): the dialog's preview states, blockers, masked hint, counter, error
      mapping, `sendId` reuse and renewal, and the menu item's enabled and disabled states.
- [ ] Browser test `e2e/receipt-whatsapp.spec.ts`:
  - issue a receipt, then use the toast action or the menu;
  - edit the message and send. Check the stack's fake outbox
    `front-end/e2e/.auth/whatsapp-outbox.jsonl`: one line with `to` as international digits, your
    `caption`, `fileName` `<receiptNo>.pdf`, and `idempotencyKey` `hope-receipt-<sendId>`;
  - the row shows "Sent on WhatsApp";
  - one error state: a caption containing `e2e:limit` makes the fake service answer 429 with
    `Retry-After: 120`. `e2e:offline` → 503 and `e2e:failed` → 502 failed are also available.
  - Add the send window to the accessibility scan in `03-screens.spec.ts`.
  - The fake service never contacts the real one; the stack removes the real key.
- [ ] `hope-erp/docs/01-frontend.md` "as built" updated.

## 6. Out of scope

- Typing or choosing another number. Sending to several donors at once. Sending anything but
  receipts on WhatsApp.
- A setting page for WhatsApp. The key is a server setting the owner manages.
- A "send on WhatsApp" checkbox in the Issue dialog itself: the toast action covers "straight after
  issuing".
- The donor portal: no change.

## 7. Pointers

- `front-end/src/features/receipts/components/receipts-view.tsx`: the row menu ("Email to donor").
- `front-end/src/features/receipts/components/receipt-dialogs.tsx`: dialog patterns (issue, void,
  preview).
- `front-end/src/features/receipts/hooks/use-receipts.ts` and `api.ts`: the issue toast
  (`toast.promise` → `waitForJob`) and the email mutation to mirror.
- `front-end/src/features/lazy-forms.ts`: how receipt dialogs are lazy-loaded.
- `front-end/src/lib/form-errors.ts`: `applyProblemToForm`, `toastProblem`, `isApiError`.
- `backend/scripts/e2e-api.ts`: the fake WhatsApp service and its outbox (`WHATSAPP_OUTBOX_FILE`).
- `backend/test/integration/receipt-whatsapp.test.ts`: the API behaviour, case by case.

---

## Codex report

**Date:** 2026-12-16

### Summary

Staff can send the stored receipt PDF from the row menu or the PDF-ready toast. The window displays the API's number exactly as returned, an attachment chip, a suggested editable message, service availability and previous delivery time. Sending leaves the email status intact. The receipt ID is the only WhatsApp dialog parameter in the URL.

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|
| AC1 | Yes, unit tested | Verified menu order, permission and read-only restrictions, all three disabled reasons, and the resend label. |
| AC2 | Yes, unit tested | Full and masked numbers, no editable destination, PDF name, focus, newline, counter, reset, service states, blockers, previous send and pending PDF polling. |
| AC3 | Yes, unit tested | MSW captured the two-field request. The same ID survives timeout, in-progress, limit, offline and rejection. Confirmed failure and explicit resend after uncertain delivery use fresh IDs. A new window after success gets a new ID. |
| AC4 | Yes, unit tested | Covered all listed POST problems, caption validation, conflict refresh, Retry-After waits, 404, uncertain delivery and draft preservation. |
| AC5 | Yes, unit tested | Success closes the window, names the receipt and API display number in the toast, and refreshes the row without changing email status. An in-flight send still completes after closing. |
| AC6 | Yes, unit tested | The completed job's toast action navigates to the matching receipt. The browser spec follows the action through sending. |
| AC7 | Yes | Local currentColor SVG with aria-hidden. No dependencies or external resources added. |

### Files changed

- Under `front-end/src/features/receipts/`, changed `api.ts`, `search-params.ts`, `hooks/use-receipts.ts` and `components/receipts-view.tsx`. Added `components/receipt-whatsapp-dialog.tsx` and its test.
- Added `front-end/src/components/icons/whatsapp-icon.tsx` and registered the dialog in `front-end/src/features/lazy-forms.ts`.
- Added `front-end/e2e/receipt-whatsapp.spec.ts` and updated `front-end/e2e/03-screens.spec.ts`.
- Updated `hope-erp/docs/01-frontend.md`, `app_context.md`, this handoff and the index.

### Tests

- Passed `npm run typecheck -w front-end`, `npm run typecheck -w packages/shared` and `npm run lint -w front-end`.
- `npm test -w front-end` passed **341 tests in 47 files**, including 35 new cases.
- Playwright discovery found **35 tests in 9 files**. The new test issues a receipt, uses the toast, checks one fake outbox line including the exact key and caption, and checks the simulated 429 on resend. The scan uses the earlier workflow receipt. Static sign-in counts are four for super admin, five for Manager Operations and five for finance.

### Checked in a browser

The full run with `NEXT_DIST_DIR=.next/e2e` stopped before any tests with `Error: spawn EPERM`. Restored `next-env.d.ts`. Browser behavior, the actual fake outbox, axe, and desktop and 360 px visual checks remain unverified. No development records or live WhatsApp messages were created.

### Deviations from the handoff

No required behavior omitted. I used the attachment chip without the optional nested preview. The existing Preview action remains available. Retries are manual after the server's wait. The button says Close while sending because closing cannot cancel delivery.

### Requests to Claude

Please run the browser suite on the disposable stack, including the new outbox test and the dialog scan. No contract changes needed.

### Questions for the owner

None.

### Found along the way

The existing BFF relays Retry-After. The previously documented Whatix 403 on this machine remains a separate live-service limitation. I did not contact Whatix.
