# FE-020 — Send a project's photos, videos and completion report to its donors on WhatsApp

| | |
|---|---|
| **Status** | Accepted (2026-12-24) |
| **Written by** | Claude Code, 2026-12-23 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | "There must be an option to send those images via WhatsApp to the donors attached to the project (denoting the status, i.e. Before, After)"; "Two numbers can be added as an option through which the images, receipts and completion reports will be sent" |
| **Backend** | Done and tested (`app_context.md`, 2026-12-23, "Project photos, videos and reports to donors on WhatsApp") |
| **Depends on** | FE-017 ("Send from" field), FE-019 (videos on the project page), FE-021 and FE-021b (build it with the kit's own dropdowns, checkboxes and progress bar) |
| **Size** | M |

## 1. Goal

From a project, staff choose approved photos and videos, or the completion report, choose donors and one of the club's numbers, and
send. It goes out in the background; staff can follow it and stop the rest.

## 2. Decisions already made

- Permission **`projects:message`**: super admin, Manager Operations, Assistant Manager, project managers.
- Managers reach all donors of the project. **Project managers only donors that a project manager added.** The API returns only those; say how many others there are.
- One WhatsApp message per donor with up to 10 files. The API writes Before, During or After on every file.
- Never send by itself, and never twice: a finished send isn't repeated by a "retry" button. Sending again is a new send, made on purpose.

## 3. API contract

Types and rules: `packages/shared/src/project-messages.ts` (read the comments).

| Method | Path | Request | Response |
|---|---|---|---|
| GET | `/projects/:id/whatsapp` | | `ProjectWhatsapp`: donors, numbers, report, suggested texts |
| POST | `/projects/:id/whatsapp` | `projectMessageCreateSchema`, header `Idempotency-Key` (one per opened window) | 201 `ProjectMessage` (200 when repeated) |
| GET | `/projects/:id/whatsapp/messages` | | `{ data: ProjectMessage[] }`, newest first |
| GET | `/project-messages/:id` | | `ProjectMessageDetail`, with each donor's state |
| POST | `/project-messages/:id/cancel` | | `ProjectMessageDetail` |

- **Errors of the POST:** 422 on `mediaIds`, `donorIds` or `from`: show it there and load the window's data again. 409: the report isn't made yet.
  503 `whatsapp-not-configured`, `whatsapp-not-connected` (the list of numbers can't be read; nothing was saved, Send may be pressed again with the same key).
- **Lookups:** `message_status`.
- **Size:** check with `projectMessageBytes(files) <= PROJECT_MESSAGE_TOTAL_BYTES` before sending. Videos with `fitsWhatsapp: false` can't be chosen; say why.

## 4. What to build

1. **Project page, card "WhatsApp to donors"** (permission `projects:message`, hidden in a read-only view): "Send photos and videos", "Send completion report"
   (only when `report` is not null; disabled with the reason until `ready`), and the list of earlier sends.
2. **The window** (a sheet; full screen on a phone):
   - **What:** approved photos and videos by stage, chosen in order, "4 of 10". For the report: its number, and "Donors get their own copy, without other donors' names."
   - **Who:** searchable list, "Select all" for those who can be chosen; hidden-middle phone number; `blocker` greyed out with its reason. A mark "Already has 3 of these"
     (from `receivedMediaIds`) or "Already has the report"; **donors who already have everything chosen start unselected**, all others selected.
     `otherDonors` > 0: "<n> more donors were added by other staff. A manager can message them."
   - **Send from:** the field from FE-017.
   - **Message:** the suggested text, editable, with a note that {name} becomes the donor's name; a preview for the first chosen donor, with the first file's
     "Before: <caption>" line below the text as it will arrive.
   - **Confirm:** "Send 4 photos and videos to 23 donors from HOPE OPERATIONS?" If more donors than `peopleRemaining`: "This number can reach <n> more people today. The rest go out by themselves as soon as it can."
3. **Following:** each send shows what, when, by whom, from which number, and counts ("18 sent, 5 waiting"). Opening it lists the donors with state and
   `detail`. Read it again every 10 seconds while `active`. "Stop the rest" when `canCancel`, with a confirmation.
   - For failed ones: "Send again to these <n>" opens the window with the same files and those donors selected. Not offered for `unconfirmed` and `partial`: say to ask the donor first.
4. **No donors, no phone, WhatsApp not set up:** each has its own plain empty state.

## 5. Acceptance criteria

- [ ] AC1 A manager sends chosen photos and a video to chosen donors from the second number; the list follows it to "Sent".
- [ ] AC2 A project manager sees only donors that project managers added, and how many others there are.
- [ ] AC3 Donors who already have what is chosen start unselected; blocked donors can't be chosen and say why.
- [ ] AC4 More than 10 files, files too large together, and a video too large for WhatsApp can't be sent, with the reason.
- [ ] AC5 A double click makes one send. After an error the same window keeps its key.
- [ ] AC6 "Stop the rest" works; waiting donors show why they wait.
- [ ] AC7 The completion report goes out the same way.
- [ ] Typecheck, lint, unit tests, accessibility scan (window and card, both themes, 360 px). Browser test: send to a donor and find it in the
  WhatsApp outbox (`from`, and `files` with type and caption). `01-frontend.md` updated.

## 6. Out of scope

- Choosing donors outside the project, scheduling, message templates, delivery and read receipts (the service doesn't report them).

## 7. Pointers

- `features/receipts/components/receipt-whatsapp-dialog.tsx`, the number field of FE-017, `features/projects/components/gallery-card.tsx`
- The worker leaves 4 seconds between messages, also in the browser-test stack.

---

## Codex report

**Date:** 2026-12-24

### Summary
Staff with `projects:message` can send approved project files or a donor’s own completion report from the project page. The sheet uses the shared Send from field and the kit controls. The card follows deliveries and lets staff stop waiting messages. Only confirmed failures offer a new send. Partial and unconfirmed results say to ask the donor what arrived first.

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|
| AC1 | Yes | In Chromium a manager chose two photos and a video in order, unchecked one donor, chose HOPE OPERATIONS and followed the send to Sent. The stand-in outbox contained one message with the expected sender, recipient, file types, personalised text and stage captions. |
| AC2 | Yes | In the review flow a project manager saw the donor they added, the count of one other donor and no name for that donor. Unit tests also check missing permission and read-only access. |
| AC3 | Yes | Reopening the sheet after delivery left the recipient unchecked. Unit tests cover already received files and reports, masked numbers, missing and shared numbers, search, Select all, manual choices and a donor removed during submission. |
| AC4 | Yes | Unit tests disabled file 11 and a video marked too large, then blocked review of three videos over the combined 36 MB limit. Each case showed its reason. |
| AC5 | Yes | Two immediate clicks produced one POST. Tests verified the same key after 422 and 503, an identical body and key after a lost response, and a new key on reopening. Chromium checked a fresh confirmation and key for a failed report. |
| AC6 | Yes | The stand-in simulated a daily limit. The card showed the reason for waiting, then Cancelled after confirmation, with no extra outbox entry. |
| AC7 | Yes | Chromium generated the PDF on the disposable stack, exercised a failed send, then confirmed a new send to the selected donor. The outbox contained the expected PDF document and message. Unit tests also cover a missing report, a pending PDF and 409. |

### Files changed
- `front-end/src/features/project-messages/` — `api.ts`, `choices.tsx`, `message-history.tsx`, `paged.tsx`, `send-sheet.tsx`, `whatsapp-card.tsx` and `whatsapp-card.test.tsx`.
- `front-end/src/features/lazy-forms.ts` and `front-end/src/features/projects/components/project-detail-view.tsx`.
- `front-end/e2e/03-screens.spec.ts`, `front-end/e2e/media-review.ts` and `front-end/e2e/project-whatsapp.ts`.
- `hope-erp/docs/01-frontend.md`, `team/handoffs/FE-020-whatsapp-to-project-donors.md`, `team/handoffs/README.md` and `app_context.md`.

### Tests
- `npm run typecheck -w front-end`, `npm run typecheck -w packages/shared` and `npm run lint -w front-end` passed.
- `npm test -w front-end -- --maxWorkers=6` passed 610/610 in 74 files, including 17 new project messaging cases.
- `npx playwright test` in `front-end/` passed 53/53 in 10.7 minutes. The full suite covered `01-auth`, `02-workflow`, `03-screens`, `04-impersonation`, `05-notifications`, `06-donor-portal`, `donor-identity`, `receipt-whatsapp` and `staff-invite` (`.spec.ts`). The PC was on AC power with a temporary wake request during the run.

### Checked in a browser
Chromium on the disposable stack. The sending sheet and expanded history passed axe and width checks at 360 and 1280 px in light and dark themes. Reviewed screenshots of the file choices, preview and history. At 360 px the Next.js development badge overlaps the footer count. The donor section also shows the count, and both footer actions are clear. All browser sends used the WhatsApp stand-in. No real messages, physical phone, other browsers or screen reader checks.

### Deviations from the handoff
None. Long lists show 50 entries at a time. Select all applies to eligible search matches across pages. If the response is lost, the sheet locks edits and allows only the same request with the same key. A new send from a failure also checks current eligibility and leaves donors who have since received everything unchecked.

### Requests to Claude
None. No API, shared type, seed or permission changes needed.

### Questions for the owner
None.

### Found along the way
In Edit project, switching an existing project to Completed showed “Left empty, today's date is used”. Saving with the date blank returned “A completed project needs a completion date”. The browser test now picks Today explicitly. I left the unrelated form unchanged.
