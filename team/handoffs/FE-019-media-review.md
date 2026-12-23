# FE-019 — Review of photos, videos and families; videos on the project page

| | |
|---|---|
| **Status** | Accepted (2026-12-23) |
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

**Date:** 2026-12-23

### Summary
Reviewers can decide on photos, videos and families at `/media-review`. The project page separates approved media from the sender’s own submissions. Staff and vendors share the picker, upload queue, previews and local thumbnails. Project videos also play on the donor’s donation page.

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|
| AC1 | Yes | In Chromium the reviewer changed a photo to During with caption “Checked work”, approved Site then Entrance in one batch, then selected the whole remaining project. The project manager saw the chosen stage, caption and order. |
| AC2 | Yes | Unit tests require one reason for a batch. In the browser the uploader read “Please take a clearer photo” after the reviewer rejected a photo. |
| AC3 | Yes | `review-view.test.tsx` returns a 409 to one ordered approval request. It checks the error, a fresh list, unchanged project and status, and no repeated write. Approval and rejection share this handler. |
| AC4 | Yes | The project manager saw their pending items, the report hint and an empty gallery while vendor uploads waited. After approval, the gallery showed approved files. The reviewer’s own photo appeared after processing. Unit tests check that readers request only approved media. |
| AC5 | Yes | A vendor submitted a family. The reviewer opened the reason dialog and approved the family after cancelling it. The project showed one family served. A component test rejects with a required reason. |
| AC6 | Yes | Chromium checked the poster and advancing playback time on the project and donor donation pages with a playable test clip. See limitations below. |
| AC7 | Yes | The project manager had no Review link and the direct URL redirected to the dashboard. Unit tests also cover read-only views. |
| AC8 | Yes | Both bell links opened the correct project and tab in Chromium. Bell tests cover the lookup icons and supplied links. |
| AC9 | Yes | Playwright found four vendor thumbnails and a local staff preview before sending. The picker test checks object URL cleanup on success, cancellation and unmount. |

### Files changed
- Route and access in `front-end/src/` — `app/(portal)/media-review/{page,loading}.tsx`, `proxy.ts`, `components/ui/toaster.tsx`, `components/shell/{nav.ts,shortcuts-help.tsx,notification-bell.test.tsx}`.
- Under `front-end/src/features/media-review/` — `api.ts`, `search-params.ts`, `review-view.tsx`, `review-view.test.tsx`, `decisions.tsx`, `media-grid.tsx`, `families.tsx`.
- Under `front-end/src/features/project-uploads/` — `preview.tsx`, `upload-picker.tsx`, `upload-picker.test.tsx`. The existing queue and sender are reused unchanged.
- Under `front-end/src/features/projects/` — `api.ts`, `image-upload.ts`, `components/{gallery-card.tsx,gallery-card.test.tsx,project-uploads.tsx,video-caption.tsx,project-form-sheet.test.tsx}`.
- Other files in `front-end/src/features/` — `project-manager.test.tsx`, `vendors/components/vendors.test.tsx`, `reports/components/reports-view.tsx`, `donor-portal/components/media-gallery.tsx`, `audit/components/audit-view.tsx`.
- Browser tests in `front-end/e2e/` — `03-screens.spec.ts`, `media-review.ts`.
- Documentation — `hope-erp/docs/01-frontend.md`, `team/handoffs/FE-019-media-review.md`, `team/handoffs/README.md`, `app_context.md`.

### Tests
- `npm.cmd run typecheck -w packages/shared`, `npm.cmd run typecheck -w front-end` and `npm.cmd run lint -w front-end` passed.
- `npm.cmd test -w front-end -- --maxWorkers=6` — 563 passed in 69 files (36.22 s). Two old photo picker assertions failed on the first full run and passed after updating the project manager tests and their API handlers.
- From `front-end/`, `NEXT_DIST_DIR=.next/e2e`, `npx.cmd playwright test --max-failures=1` — 51 passed in 8.2 minutes after the last change. This covered `01-auth`, `02-workflow`, `03-screens`, `04-impersonation`, `05-notifications`, `06-donor-portal`, `donor-identity`, `receipt-whatsapp` and `staff-invite`. Restored `next-env.d.ts` after each run.
- `npm.cmd run test:perf -w front-end` ran before the small toast sizing fix and failed the existing 170 kB JavaScript limit on all 13 measured routes. Largest contentful paint and layout shift passed on all 13 (maxima 512 ms and 0.019). This suite does not measure `/media-review`.

| Route | JS (kB) | Route | JS (kB) |
|---|---:|---|---:|
| /dashboard | 438 | /receipts | 345.3 |
| /donors | 344.3 | /reports | 328.4 |
| /donations | 346.3 | /admin/users | 345.6 |
| /payments | 344.1 | /admin/lookups | 319.9 |
| /projects | 351.2 | /admin/audit | 339.5 |
| /vendors | 340 | /admin/import | 317.7 |
| /allocations | 320.5 | | |

### Checked in a browser
- Inspected Chromium screenshots of Review on desktop and phone. Axe and width checks covered the grid, viewer, Families and rejection dialog in light and dark at 1280 and 360 px. Exercised keyboard decisions, vendor and staff uploads, both notifications, the project gallery and donor playback.
- The disposable worker stores a text marker for videos. The browser storage fixture serves a short generated WebM at the returned video URL. The submission, review, project, allocation and donor data use the disposable API. Live storage, MP4 transcoding, physical devices, screen readers, Firefox and Safari were not tested.

### Deviations from the handoff
- The existing project media upload browser flow was the vendor test. Extended it with separate project manager and donor sessions. The staff photo picker also had two older unit assertions, updated for the stage-first flow.
- Selection follows click order. For projects spanning pages, Select whole project checks the full pending list up to the API limit of 50. Larger sets prompt the reviewer to select smaller batches. The linked project count follows all cursors because the list has no total.

### Requests to Claude
None. No API, shared type, seed or dependency changes needed.

### Questions for the owner
None.

### Found along the way
Axe flagged a video duration missing from the button’s accessible name. Fixed the labels on Review and the project gallery. The first full browser run stopped at test 40 (39 passed, 11 remaining) when axe caught the 20 px Close toast button over the viewer. Increased the shared minimum to 28 px and checked its touch target before dismissing the rejection message in the browser test. The existing staff JavaScript budget overrun remains open.

During the full run React logged a hydration warning for `aria-hidden` attributes in Payments inside a staff view. Next also flagged the sign-in logo as a candidate for eager loading. The related tests passed. Both warnings are outside FE-019 and remain unaddressed.
