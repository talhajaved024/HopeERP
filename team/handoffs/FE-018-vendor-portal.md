# FE-018 — Vendor portal, and giving a vendor access

| | |
|---|---|
| **Status** | Ready |
| **Written by** | Claude Code, 2026-12-23 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | "Vendor should be able to login with own account"; "Vendor also should be able to send images/videos of its assigned projects"; "Vendor will also add beneficiary data of beneficiaries' families" |
| **Backend** | Done and tested (`app_context.md`, 2026-12-23, "Vendor portal, review by Manager Operations…") |
| **Depends on** | FE-017 first (same shell files) |
| **Size** | L |

## 1. Goal

A vendor signs in on a phone, sees the projects given to them, sends photos and videos marked Before, During or
After, adds families, and sees what was approved or rejected and why. A manager gives and removes that access.

## 2. Decisions already made

- Sign-in is **Vendor ID and password**. No email, no authenticator app, no "remember me".
- First sign-in, and a forgotten password: a **one-time code from a manager** (7 days, 5 tries).
- A vendor never sees donors, money, staff names, other vendors, or what others added. Don't add such text or links.
- Everything sent waits for approval. The vendor can take it back until it is decided.
- Vendors work in the field: **design for a 360 px phone first**, large targets, plain words, few steps.

## 3. API contract

Vendor side, all under `/v1/vendor-portal` (through `/bff/vendor-portal`). Types: `packages/shared/src/vendor-portal.ts`
and `project-uploads.ts`; read their comments.

| Method | Path | Request | Response |
|---|---|---|---|
| POST | `/auth/login` | `vendorLoginSchema` | 200 `{ vendor: VendorSession }`; one 401 for every refusal (wrong, locked, switched off) |
| POST | `/auth/setup/check` | `vendorSetupCheckSchema` | 200 `{ name, expiresAt }`; 422 on `code`. **Every wrong code uses up one of 5 tries**: call it only on submit |
| POST | `/auth/setup` | `vendorSetupSchema` | 200, signed in; 422 on `code` or `password` |
| POST | `/auth/refresh`, `/auth/logout` | | 204 |
| GET | `/me` | | `VendorSession` |
| GET | `/projects` · `/projects/:id` | | `{ data: VendorProject[] }` · `VendorProjectDetail` |
| POST | `/projects/:id/uploads/presign` | `projectUploadPresignSchema` | 201 `{ uploadUrl, key }` |
| POST | `/projects/:id/uploads` | `projectUploadCreateSchema` | 201 `UploadInReview`, `processing` |
| DELETE | `/uploads/:id` · `/families/:id` | | 204; 409 when already decided |
| POST | `/projects/:id/families` | `vendorFamilySchema`, header `Idempotency-Key` | 201 `FamilyInReview` (200 when repeated) |

Staff side, permission `vendors:manage`:

| Method | Path | Response |
|---|---|---|
| GET | `/vendors/:id/portal-access` | `VendorPortalAccess` |
| POST | `/vendors/:id/portal-access/code` | `VendorAccessCodeIssued`, answered once. 409 for a vendor who is switched off |
| DELETE | `/vendors/:id/portal-access` | 204: cancels the code, closes the account, signs the vendor out |

- **Cookies:** `COOKIE_VENDOR_ACCESS`, `COOKIE_VENDOR_REFRESH`, `COOKIE_VENDOR_CSRF` (constants). Writes send the vendor
  CSRF cookie in `CSRF_HEADER`. A staff, a donor and a vendor session can exist in one browser and never mix.
- **Errors:** 409 `project-closed` (cancelled project); 429 with `Retry-After`; 503 when file storage is down.
- **Lookups:** the vendor has no `/lookups`. `VendorProject.statusLabel` comes with the project. For stage and review status,
  use a small label map inside the vendor feature: Before / During / After, and "Being prepared", "Waiting for approval",
  "Approved", "Not accepted", "Couldn't be used". This is the one agreed exception to the lookups rule.

## 4. What to build

1. **Session plumbing:** a third area beside staff and donor in `proxy.ts`, `lib/server/refresh-session.ts`, the BFF route
   (`refreshArea`, `OWN_SESSION_PATH`: a vendor call is never put inside a staff view), and `lib/vendor-auth.ts` /
   `lib/vendor-client.ts` like the donor pair. Access lapses after 15 minutes, the sign-in after 30 days.
2. **Pages:** `/vendor/login`, `/vendor/setup` (public), `/vendor` (projects) and `/vendor/projects/[id]`. A signed-in vendor who
   opens `/vendor/login` goes to `/vendor`. `/login` gets a quiet link "Vendor? Sign in here"; the Staff / Donor flip stays.
3. **Set-up in two steps:** Vendor ID and code, then "Welcome, <name>. Choose a password" with the password rules. Under the
   sign-in form: "First time here, or forgot your password? Use the code from HOPE Club."
4. **Projects:** cards with title, code, type, area, status, and "3 waiting · 12 approved · 1 not accepted". Empty: "No
   projects have been given to you yet."
5. **A project:** first the sending part, then "Photos and videos", then "Families".
   - Choose Before, During or After **first**, with large buttons and nothing preselected, then Take photo / Choose from phone (several at once).
   - Photos: JPEG, PNG or WebP. Reuse the project gallery's preparation (`features/projects/image-upload.ts`): it makes them
     smaller and removes the location. Videos: MP4, MOV or WebM up to 300 MB (`PROJECT_VIDEO_*` constants), sent as they are.
   - Each file shows its own progress, a Cancel, and Try again after a failure; one failure doesn't stop the others. Send at
     most 2 files at a time. Warn before leaving the page while something is uploading.
   - An optional caption per file.
   - While anything is `processing`, read the project again every 5 seconds; stop when nothing is.
   - Items show the picture (a video opens in a player), stage, state, `failure` or `decisionNote`, and Remove until decided.
   - `canSend: false`: no sending, and "This project was cancelled."
6. **Families:** a form with head of family (required), number of families, people, contact and notes, and the vendor's own list with
   its states. One `Idempotency-Key` per opened form. Say: "HOPE Club checks these before they count."
7. **Vendor page (staff), card "Portal access"**, like the donor's one: status, last sign-in, code details.
   - "Give a sign-in code" ("Give a new code" when there is an account or a code) shows the code once, large, with Copy and the text
     to pass on: "Open <origin>/vendor/setup, enter Vendor ID <VN-…> and code <ABCD-EFGH>. It works until <date>."
   - "Remove access" asks first: "<Name> is signed out now and can't sign in until you give a new code."
   - Say on the switch-off confirmation of a vendor that it also ends their portal access.

## 5. Acceptance criteria

- [ ] AC1 A vendor sets up with a code, signs out, signs in again with ID (typed in any form: "vn 12") and password.
- [ ] AC2 Wrong password, unknown ID and a locked account show the same message; a wrong code says to ask for a new one.
- [ ] AC3 The session refreshes by itself; a vendor whose access is removed lands on the vendor sign-in page at the next action.
- [ ] AC4 A vendor sends several photos and a video, each with its stage; states, rejection reasons and removal work.
- [ ] AC5 A failed upload can be tried again without choosing the file again; the others finish.
- [ ] AC6 Families can be added and taken back; a double tap makes one.
- [ ] AC7 A manager gives a code, sees the state change, and removes the access. Without `vendors:manage` nothing of it shows.
- [ ] AC8 Staff, donor and vendor signed in at the same time in one browser stay separate (unit tests of proxy and BFF).
- [ ] AC9 Every vendor page works at 360 px in both themes, and is in the accessibility scan.
- [ ] Typecheck, lint, unit tests; browser test of set-up, sign-in, sending a photo and a family. `01-frontend.md` updated.

## 6. Out of scope

- Reviewing (FE-019) and WhatsApp to donors (FE-020). Notifications for vendors. A vendor changing their password while signed in.

## 7. Pointers

- `features/donor-auth/`, `app/(auth)/donor/setup`, `features/donor-portal/components/donor-shell.tsx`, the donor's Portal access card, `lib/donor-*.ts`
- `putWithProgress` in `features/donations/media.ts`
- Browser tests: `users.json` has `vendor` (`vendorCode`, `password`, `projectId`: one project) and `vendorSetup` (`vendorCode`, `setupCode`).
  The stack answers with a ready-made photo or video for any upload; your test answers the PUT, as the vendor image tests do.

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
