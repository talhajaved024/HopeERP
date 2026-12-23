# FE-019 — Review of photos, videos and families; videos on the project page

| | |
|---|---|
| **Status** | Ready |
| **Written by** | Claude Code, 2026-12-23 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | "Images and videos received by vendor first must be reviewed by Operations Manager only, and after approval […] attached to the project"; "those images need to get verified first by the Operation Managers, then could be seen by all staff" |
| **Backend** | Done and tested (`app_context.md`, 2026-12-23) |
| **Depends on** | FE-018 (shares the upload parts) |
| **Size** | L |

## 1. Goal

Managers see everything that waits in one place and approve or reject it quickly. Staff see on the project what is approved, and
what happened to their own uploads. Projects show videos too.

## 2. Decisions already made

- Permission **`media:review`**: super admin, Manager Operations, Assistant Manager. Nobody else sees what waits, except its uploader.
- Photos and videos staff upload wait as well. Those of someone with `media:review` are approved as soon as they are ready.
- A rejection needs a reason, shown to the uploader. Rejected ones are deleted after 90 days.
- A decision is final. An approved photo is removed on the project page, as today.

## 3. API contract

Types: `packages/shared/src/project-uploads.ts`.

| Method | Path | Permission | Request | Response |
|---|---|---|---|---|
| GET | `/project-uploads?status=&projectId=&cursor=&limit=` | `media:review` | `status` is `pending` unless given; `all` too | `Paginated<ProjectUpload>` |
| POST | `/project-uploads/approve` | `media:review` | `uploadsApproveSchema`: up to 50 `{ id, stage?, caption? }`, in the order they should have on the project | `{ data: ProjectUpload[] }` |
| POST | `/project-uploads/reject` | `media:review` | `uploadsRejectSchema`: `{ ids, note }` | same |
| GET | `/family-submissions?…` | `media:review` | same query | `Paginated<FamilySubmission>` |
| POST | `/family-submissions/:id/approve` · `/reject` | `media:review` | reject: `familyRejectSchema` | `FamilySubmission` |
| POST | `/projects/:id/uploads/presign` · `/projects/:id/uploads` | `projects:write` | as in FE-018 | as in FE-018 |
| GET | `/projects/:id/uploads` | `projects:write` | | `{ data: UploadInReview[] }`: the caller's own that aren't approved |
| DELETE | `/project-uploads/:id` | `projects:write` | | 204; 409 when decided |
| GET | `/projects/:id/videos` | `projects:read` | | `{ data: ProjectVideo[] }` |
| PATCH | `/projects/:id/videos/:videoId` | `projects:write` | `imageUpdateSchema` | `ProjectVideo` |
| DELETE | `/projects/:id/videos/:videoId` | + `records:remove` | | 204 |

- **All or none:** 409 on approve or reject means someone else decided one meanwhile. Show the message and load the list again.
- **Notifications:** kinds `media_submitted` (→ `/media-review?project=<id>`) and `families_submitted` (→ `/media-review?tab=families&project=<id>`).
- **Lookups:** `review_status`, `image_stage`. Links in answers work for an hour; the `/projects/:id/images` ones for 5 minutes, as before.
- `/projects/:id/images/presign` and `/confirm` still work, but stop using them: a finished job no longer means the photo is on the project.

## 4. What to build

1. **Page `/media-review`** "Review", nav entry after Projects (permission `media:review`), also inside a view (`proxy.ts` has the list of
   pages a view may open). Two tabs: Photos and videos, Families. Filters in the URL: `project`, status (Waiting by default).
2. **Photos and videos:** a grid grouped by project (title, code, link), 20 a page. Each tile: picture, stage, caption, video length, sender
   ("<vendor name>, VN-…" or the staff name; "A staff member" when null), when. Opening one shows it large or plays it, with next and
   previous, Approve and Reject in reach, and stage and caption editable before approving.
   - Select several (whole project too): "Approve 8" and "Reject 8…". Reject asks for one reason for all.
   - `fitsWhatsapp: false`: a note "Too large for WhatsApp: shown in the portals only."
   - Keyboard: arrows, Enter opens, A approves, R rejects while one is open; described in the shortcuts help.
3. **Families:** a table with head of family, families, people, contact, notes, project, vendor; Approve, or Reject with a reason.
4. **Project page:** the Photos card becomes "Photos and videos".
   - Uploading uses the new endpoints and accepts videos. After sending: "Sent for approval", or "Added" for someone with `media:review`.
   - Under it "Your uploads waiting for approval": own items with state, reason and Remove. Hidden when empty. Read again every 5 seconds while one is processing.
   - Videos appear in their stage after the photos, with a play mark and length, and can be captioned, ordered among videos, and removed like photos.
   - For `media:review`: "<n> waiting for review" with a link to the filtered page.
   - The completion report still needs an **approved** "after" photo. Say so when one only waits.
5. **Donor portal:** a donation's media already contains project videos. Check that a project video plays, with its still picture.
6. **Audit and bell:** new actions and kinds come from lookups; check their icons and links.
7. **The shared upload picker (from the FE-018 review):** show a small picture of each chosen photo beside its name, for vendors and
   staff. Phone photos are all called IMG_…, so the name alone doesn't tell which caption belongs to which. Use a local object URL
   (the CSP allows `blob:`) and release it when the file is sent, cancelled or the page closes. A video may keep a film icon.

## 5. Acceptance criteria

- [ ] AC1 A manager approves one, several and a whole project; they appear on the project in the chosen order, stage and caption.
- [ ] AC2 Rejecting needs a reason; the uploader reads it.
- [ ] AC3 A 409 reloads the list, without losing the filters.
- [ ] AC4 A project manager's upload shows as waiting to them only, and on the project after approval. A manager's own is there at once.
- [ ] AC5 Families: approve adds them to the project's beneficiaries and count; reject asks for a reason.
- [ ] AC6 Videos play on the project page and in the donor portal.
- [ ] AC7 Without `media:review` there is no nav entry, and the page address shows the usual "no access".
- [ ] AC8 Both notifications open the right tab and project.
- [ ] AC9 Each chosen photo shows its picture before sending, in the vendor portal and on the project page.
- [ ] Typecheck, lint, unit tests, accessibility scan of the new page in both themes and at 360 px. Browser test: a vendor sends, a manager approves,
  a project manager sees it. Update existing browser tests that upload a project photo. `01-frontend.md` updated.

## 6. Out of scope

- Undoing a decision, comments between reviewer and vendor, WhatsApp to donors (FE-020), Google Drive.

## 7. Pointers

- `features/projects/components/gallery-card.tsx`, `features/projects/image-upload.ts`, `features/submissions/` (a similar review), `features/donor-portal/components/media-gallery.tsx`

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
