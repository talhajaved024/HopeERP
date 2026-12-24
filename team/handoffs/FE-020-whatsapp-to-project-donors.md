# FE-020 — Send a project's photos, videos and completion report to its donors on WhatsApp

| | |
|---|---|
| **Status** | Ready |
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

*Filled in by Codex when the work is done. Set the status at the top to "Done, in review" (or "Blocked"), and update the row in `team/handoffs/README.md`.*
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
