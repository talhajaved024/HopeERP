# FE-017 — Assistant Manager, shared records, and "Send from" on WhatsApp

| | |
|---|---|
| **Status** | Accepted (2026-12-23) |
| **Written by** | Claude Code, 2026-12-23 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | "A new User Account type (Assistant Manager) for Manager Operations"; "Manager operations will now be able to see all added Donors Info and Donations. Only Project Managers will now see their own among themselves"; "Two Numbers can be added as an option through which the Images, Receipts and Completion reports will be sent" |
| **Backend** | Done and tested (`app_context.md`, both entries of 2026-12-23) |
| **Depends on** | nothing |
| **Size** | M |

## 1. Goal

Manager Operations can appoint an Assistant Manager and end it. The screens say correctly who sees which records.
Staff choose which of the club's WhatsApp numbers a receipt goes out from. Project photos and completion reports on
WhatsApp come in a later handoff and will reuse the same "Send from" field.

## 2. Decisions already made

- Assistant Manager is an **appointment** on top of a person's own role. It is never an option in a role dropdown.
- An assistant has everything Manager Operations has, except `users:manage`.
- Lookups, project serials and the spreadsheet import now need **`settings:manage`**, not `users:manage`.
- Data scope has a third value, **`role`**: records shared with everyone who has the same role. Project managers have it.
- The list of WhatsApp numbers always comes from the API. Never write a number into the page, and never guess one.

## 3. API contract

| Method | Path (`/v1/…`, through `/bff/…`) | Permission | Request | Response |
|---|---|---|---|---|
| PATCH | `/admin/users/:id` | `users:manage` | `{ assistantManager: true \| false }`, alone or with other fields | `AdminUser` |
| GET | `/admin/users`, `/admin/users/:id` | `users:manage` | | `AdminUser` with `assistantSince: string \| null`, `canBeAssistant: boolean` |
| GET | `/auth/me` | session | | for an assistant: `user.role` `"assistant_manager"`, `user.roleLabel` "Assistant Manager"; `dataScope` may be `"role"` |
| PATCH | `/admin/roles/:code` | `roles:manage` | `{ dataScope: "all" \| "role" \| "own" }` | `RoleSummary` |
| GET | `/receipts/:id/whatsapp` | `receipts:issue` | | `ReceiptWhatsappPreview` with `numbers: WhatsappNumber[] \| null` |
| POST | `/receipts/:id/whatsapp` | `receipts:issue` | `receiptWhatsappSendSchema`, now with `from` | `ReceiptWhatsappSent` |

- **Shared types:** `users.ts`, `rbac.ts` (`DATA_SCOPES`), `receipts.ts` (`WhatsappNumber`; read the comments above it), `constants.ts` (`ASSISTANT_MANAGER_ROLE`, `settings:manage`).
- **Errors:** `422` on `assistantManager` → show the message in the dialog; `403` on your own account (don't offer it). `422` on `from` → show it on the field and load the preview again.
- **Lookups:** `data_scope` has a new entry `role`, "Shared within the role". `GET /lookups` leaves Assistant Manager out of `roles` on purpose; only `/admin/roles` lists it.
- `Receipt.whatsappFrom`: the id of the number it was last sent from; null means the default number.
- `ReceiptWhatsappPreview.service` is deprecated. Stop using it.

## 4. What to build

1. **Users list:** a badge "Assistant Manager" beside the person's own role while `assistantSince` is set.
2. **Users, row menu:** "Appoint as Assistant Manager" when `canBeAssistant` is true and `assistantSince` is null; "Remove as Assistant Manager" when it is set. Both ask first:
   - Appoint: title "Make <name> an Assistant Manager?", text "They will see all donors and donations and can do what Manager Operations does, except manage staff accounts. They keep their own role, <role>, and are signed out now so the change applies." Button "Appoint".
   - Remove: title "Remove <name> as Assistant Manager?", text "They go back to their own role, <role>, and are signed out now." Button "Remove".
3. **Changing the role or deactivating** (edit sheet): when `assistantSince` is set and the account is being deactivated, the confirmation also says "Their appointment as Assistant Manager ends."
4. **`settings:manage`:** nav entries Import and Lookups, their pages' guards, and the checks in `lookups-view.tsx`. Users stays on `users:manage`.
5. **Admin → Roles:** all three scopes. Today the dropdown turns every value except `all` into `own`: that must go. New confirmation text for `role`: "<n> accounts with this role will see the donors and donations added by anyone with this role, with their payments, receipts and allocations. Other people's records disappear from their screens." Button "Share within the role". Update the page's explanation to name the three choices.
6. **`OwnRecordsHint`:** also for `role`, with "you or another <role label>" wording, for example "You see the donations recorded by you and other project managers…". Check other texts that say "you added" (the masked number in the WhatsApp window, donor contacts) and make them true for shared records.
7. **WhatsApp window, "Send from":**
   - A dropdown above the message, filled from `numbers`. Start on `isDefault` if it is ready, otherwise on the first ready number.
   - Show the name and "<n> left today". `ready: false` shows "not connected" and can't be chosen.
   - At `peopleRemaining` 0, warn but allow: the number can still message people it messaged in the last 24 hours. Say when it resets if `resetAt` is set.
   - `numbers: null` while nothing else blocks the send: "We can't read the club's WhatsApp numbers right now." with Try again, and Send disabled.
   - **A retry keeps the same `from` and `sendId`.** Lock the dropdown after `whatsapp-timeout`, `whatsapp-in-progress` and `whatsapp-unconfirmed`. After `whatsapp-failed`, `whatsapp-limit`, `whatsapp-not-connected` and `whatsapp-rejected` nothing was sent: the dropdown is free, and choosing another number makes a **new** `sendId`.
   - After an explicit "Send again anyway" (unconfirmed), the dropdown is free again, with a new `sendId`.
8. **Receipts list:** "Sent on WhatsApp" stays as it is. No number is shown there.

Build the "Send from" field as its own component (for example `src/components/whatsapp-number-field.tsx`): the next handoff uses it too.

## 5. Acceptance criteria

- [ ] AC1 Manager Operations appoints and removes an assistant from Users, with the confirmations above; the badge follows.
- [ ] AC2 An assistant sees Vendors, Lookups, Import, Audit log and Announcements in the menu, and not Users.
- [ ] AC3 "Assistant Manager" is never an option in a role dropdown or role filter.
- [ ] AC4 Admin → Roles shows and saves all three scopes, each with its own confirmation.
- [ ] AC5 A project manager reads texts that are true for shared records.
- [ ] AC6 The WhatsApp window sends from the chosen number, and handles offline numbers, 0 left, and `numbers: null`.
- [ ] AC7 A retry never changes the number; changing the number after a definite failure uses a new `sendId`.
- [ ] Typecheck, lint and front-end tests pass; counts in the report. Unit tests for AC1 to AC7.
- [ ] Browser tests: appoint, sign in as the assistant, check the menu, remove; send a receipt from the second number. **`04-impersonation.spec.ts` and any test that relies on Manager Operations or project managers seeing only their own records must be updated**: the defaults changed. The stand-in WhatsApp service offers `Hope_club_ads`, `HOPE_OPERATIONS` and an offline `E2E_OFFLINE`, and writes `from` to the outbox.
- [ ] `hope-erp/docs/01-frontend.md` "as built" updated.

## 6. Out of scope

- Vendor accounts, photo approval, project photos or completion reports on WhatsApp: next handoffs.
- Choosing a remembered or per-user default number.

## 7. Pointers

- `features/users/components/` (`users-view`, `edit-user-sheet`), `features/roles/components/roles-view.tsx`, `components/own-records-hint.tsx`, `components/shell/nav.ts`
- `features/receipts/components/receipt-whatsapp-dialog.tsx` already handles `sendId` and `Retry-After`.

---

## Codex report

**Date** 2026-12-23

**Status** Done, in review

### Summary
Manager Operations can appoint and remove assistants in Users. Import and Lookups follow the settings permission. Roles supports all three scopes, and the portal explains what staff can see. The receipt dialog uses the new shared Send from field and preserves the sender and send ID for safe retries.

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|
| AC1 | Yes | Manager Operations appointed the seeded Viewer, checked both badges and removed the appointment. Unit tests checked the PATCH bodies, 422 message, self and ineligible accounts, and the deactivation warning. |
| AC2 | Yes | The assistant signed in, saw Vendors, Lookups, Import, Audit log and Announcements, opened Lookups and Import and was redirected from Users. The unit tests distinguish settings access from account management. |
| AC3 | Yes | Checked the invitation, edit and filter choices. They use the API’s assignable roles. An appointment code in a filter URL is ignored. |
| AC4 | Yes | Unit tests checked all three confirmations and saved values. The browser changed Manager Operations to role, own and back to all and checked read-only impersonation access. |
| AC5 | Yes | Tests checked the shared wording for money, dashboard, contacts and submissions. The project manager saw the shared scope on the dashboard. Hidden contact and masked phone messages refer to access. |
| AC6 | Yes | The receipt test chose the second number and verified it in the request and stand-in outbox. Unit tests covered disconnected numbers, default selection, zero allowance, a missing list, rejected choice and refresh. |
| AC7 | Yes | MSW recorded the same sender and ID through a timeout and an in-progress response. Each definite failure allowed changing sender with a fresh ID. Unconfirmed delivery required explicit acknowledgement. |

### Files changed
- Users in `front-end/src/features/users/` — `api.ts`, `components/users-view.tsx`, `components/users-view.test.tsx`, `components/edit-user-sheet.tsx`, `components/edit-user-sheet.test.tsx` and `components/new-user-sheet.test.tsx`.
- Settings in `front-end/src/` — `components/shell/nav.ts`, `app/(portal)/admin/import/page.tsx`, `app/(portal)/admin/lookups/page.tsx`, `features/lookups/components/lookups-view.tsx` and `features/lookups/components/lookups-view.test.tsx`.
- Record scope in `front-end/src/` — `features/roles/components/roles-view.tsx`, `features/roles/components/roles-view.test.tsx`, `components/own-records-hint.tsx`, `components/own-records-hint.test.tsx`, `features/donors/components/donors-view.tsx`, `features/donors/components/donor-detail-view.tsx` and `test/lookups.ts`.
- WhatsApp in `front-end/src/` — `components/whatsapp-number-field.tsx`, `features/receipts/components/receipt-whatsapp-dialog.tsx` and `features/receipts/components/receipt-whatsapp-dialog.test.tsx`.
- Success notification contrast in `front-end/src/components/ui/toaster.tsx`.
- Browser tests in `front-end/e2e/` — `03-screens.spec.ts`, `04-impersonation.spec.ts`, `05-notifications.spec.ts` and `receipt-whatsapp.spec.ts`.
- Documents — `hope-erp/docs/01-frontend.md`, `app_context.md`, `team/handoffs/README.md` and `team/handoffs/FE-017-access-and-whatsapp-number.md`.

### Tests
- `npm run typecheck -w packages/shared`, `npm run typecheck -w front-end` and `npm run lint -w front-end` passed.
- `npm test -w front-end -- --maxWorkers=6` passed all 522 tests across 63 files, up from 505 tests.
- `npx playwright test --max-failures=1` passed all 50 browser tests in 6.9 minutes. An expanded follow-up scan found the contrast issue below. After the last changes, `npx playwright test e2e/04-impersonation.spec.ts e2e/receipt-whatsapp.spec.ts --output=test-results/access-final --max-failures=1` passed all four tests in 56.3 seconds. Only the focused browser tests were repeated after the fixes. Both typechecks, lint and the full unit suite were repeated.
- Browser runs used `NEXT_DIST_DIR=.next/e2e` and `ACCESS_SCREENSHOTS=1`. Restored `next-env.d.ts` after each run.

### Checked in a browser
Reviewed Chromium screenshots and axe results at 1280 and 360 px in light and dark for Roles, both appointment confirmations and Send receipt on WhatsApp. Checked the assistant’s menu and page access on desktop. The disposable stack used synthetic accounts and the Whatix stand-in. No real message was sent. Physical phones and screen readers were not tested.

### Deviations from the handoff
No scope changes. After unconfirmed delivery, “Send again anyway” unlocks the sender and prepares a fresh ID. Staff then press “Send on WhatsApp” to send. Limits and disconnection waits stay with the affected number when switching.

### Requests to Claude
None.

### Questions for the owner
None.

### Found along the way
- At 360 px the new scope label was clipped. Each role now has a full-width selector under its description on small screens. Added a browser layout check.
- The extra removal scan caught a success notification with 4.25:1 contrast in the light theme. Updated the shared success text colour using the existing theme tokens. The browser test scans the visible appointment notification separately and waits for it to close before scanning removal.
