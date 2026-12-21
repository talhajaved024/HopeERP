# FE-009 — Vendors: a Vendors screen for managers, and a vendor on projects

| | |
|---|---|
| **Status** | Accepted (2026-12-21) |
| **Written by** | Claude Code, 2026-12-21 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | "We need to add one more Tab named "Vendor". Now the Super Admin and Manager Operations will be able to add a new vendor. […] when we add a new project there will be a new lookup drop down containing Vendor Name and Id. And when selected then it is attached to the Project. And only visible to the hope club staff not to the donors." |
| **Backend** | Done and tested (`app_context.md` entry 2026-12-21, migration `0056`) |
| **Depends on** | FE-008 (accepted) |
| **Size** | L (2 days) |

## 1. Goal

The club pays vendors to carry out projects. Managers keep each vendor's contact, identity and bank details in one place, and
staff attach a vendor to a project.

## 2. Decisions already made (owner, 21 Dec)

- **Only `vendors:manage`** (Super Admin, Manager Operations) opens vendor records. All other staff see only the vendor's **name
  and ID**, in the project form and on the project page. Donors see nothing.
- **A vendor is optional on a project**, one per project, and can be changed or removed later.
- **Name and phone are required.** CNIC front and back, the vendor's picture and the bank details can be added later. The list
  shows what is missing.

My choices:
- The system gives the ID (`VN-000001`).
- Vendors are switched off, never deleted. A project keeps a vendor that is switched off later.
- All managers see all vendors, whoever added them.

## 3. API contract (`packages/shared/src/vendors.ts`)

| Route | Permission | Notes |
|---|---|---|
| `GET /v1/vendors/options` | `projects:read` | `{ data: VendorRef[] }`: `{id, vendorCode, name}`, switched-on vendors, by name |
| `GET /v1/vendors?search=&active=&limit=&cursor=` | `vendors:manage` | `Paginated<VendorListItem>`; search matches name or ID |
| `GET /v1/vendors/:id` | `vendors:manage` | `Vendor`; each call is recorded in the audit log |
| `POST /v1/vendors/image-uploads` | `vendors:manage` | `{slot, mimeType, bytes}` → `ImagePresigned` |
| `POST /v1/vendors` | `vendors:manage` | `vendorCreateSchema` → 201 `Vendor` |
| `PATCH /v1/vendors/:id` | `vendors:manage` | `vendorUpdateSchema` → `Vendor` |

- **Images work like profile pictures** (`avatar-picker.tsx`): on Save, prepare the image, ask for an upload URL, PUT the
  file, then send its `key` as `photoKey`, `cnicFrontKey` or `cnicBackKey`. There is no job to wait for. On PATCH, `null`
  removes an image and a missing field leaves it alone.
- **Errors:** 422 with the field's name (`name`, `phone`, `photoKey`, `cnicFrontKey`, `cnicBackKey`, …). After a 422 the
  uploads are still valid, so reuse their keys on the next Save instead of uploading again.
- **Image links stop working after five minutes.** Load the vendor again when a screen has been open longer, and don't keep the
  links anywhere.
- `missing` lists `"photo" | "cnic_front" | "cnic_back" | "bank"`.
- **Projects:** `Project.vendor: VendorRef | null`. `POST` and `PATCH /v1/projects` accept `vendorId` (`null` or `""` for
  none). 422 on `vendorId` when a newly chosen vendor is switched off or unknown.

I added `vendor: null` to the fixture in `project-form-sheet.test.tsx` so it compiles.

## 4. What to build

### 4.1 Vendors screen (`/vendors`)
- Menu entry **Vendors** after Projects, permission `vendors:manage`, shortcut `g v`. Without the permission, the page behaves
  like the other protected pages.
- Add `vendors` to the list of screens allowed in `src/proxy.ts` for `/view-as/…`, or the page is a 404 inside a view.
- List: picture, **Vendor ID**, name, phone, projects, details (Complete, or what is missing: "CNIC back, bank details"), and
  a "Switched off" badge. Search, an All / In use / Switched off filter, paging, skeleton and empty state as on other lists.
- **Add vendor** opens a sheet; `?new=true` opens it too. Also a quick action "New vendor".

### 4.2 Vendor form (add and edit)
- **Vendor:** name*, phone*. When adding: "The vendor ID is given when you save."
- **Pictures:** vendor's picture, CNIC front, CNIC back. Each has a labelled picker with a preview, Replace and Remove. JPEG,
  PNG or WebP. Reuse `validateImageFile` and `prepareImage` from `features/projects/image-upload.ts`. On a phone the picker
  must allow the camera.
- **Bank details:** bank name, account title, account number.
- If one image fails to upload, say which one and keep everything typed.

### 4.3 Vendor page (`/vendors/:id`)
- Heading with picture, name, ID and status; phone; bank details (copy button on the account number); CNIC front and back,
  which open larger in a dialog; what is missing; the vendor's projects as links.
- Actions: Edit, Switch off / Switch on. Confirm switching off: "It is no longer offered for projects. Projects that have it
  keep it."

### 4.4 Vendor on projects
- **Project form:** a **Vendor** dropdown, optional, showing "Name · VN-000001", with search (`components/ui/combobox.tsx`) and
  "No vendor". Filled from `/vendors/options`, loaded when the form opens. When editing, keep the current vendor as an option
  even if it's switched off. If the list can't load, the rest of the form must still save, leaving the vendor unchanged.
- **Project page:** a **Vendor** row with name and ID, or "None". It links to the vendor only with `vendors:manage`.
- Two vendors can have the same name, so always show the ID.

## 5. Acceptance criteria

- **AC1:** With `vendors:manage`: add a vendor with only name and phone, add the rest later, replace and remove images, switch
  off and on. The list and page refresh each time.
- **AC2:** Without `vendors:manage`: no menu entry, quick action, page or link, and no request to any vendor route except
  `/vendors/options`.
- **AC3:** Field errors, including image errors, appear on their own field. Saving again after an error doesn't upload the
  same image twice.
- **AC4:** The project form sets, changes and removes the vendor, keeps a switched-off one, and saves without one.
- **AC5:** The project page shows name and ID to all staff.
- **AC6:** The donor portal is unchanged: no vendor type, text or request in it.
- **AC7:** In a read-only view: no add, edit or switch actions.
- **AC8:** No vendor data or image link in `localStorage`, `sessionStorage`, the URL or console logs. The vendor detail query
  isn't prefetched on hover, because each call is recorded as someone opening the record.
- **AC9:** Unit tests for AC1–AC8. Browser test: Manager Operations adds a vendor with all three images, and a project manager
  picks it in the project form and sees name and ID on the project page. New screens and dialogs are in the accessibility scan
  (light and dark, 1280 and 360 px).
- **AC10:** Typecheck, lint, all unit tests and the browser suite pass. `hope-erp/docs/01-frontend.md` updated.

**Browser tests and uploads:** the test stack has no storage server. Answer the browser's `PUT` to `/e2e-storage/**` yourself
with `page.route` (status 200). The API then reads any vendor upload as a plain green picture, so saving works as in real life.
Image links on that stack don't load; answer them with `page.route` too if a check needs to see one.

## 6. Out of scope

- Payments to vendors, vendor totals, several vendors on one project.
- Vendors in exports, global search, receipts, completion reports or notifications.
- Filtering projects by vendor.

## 7. Pointers

- `features/users/components/avatar-picker.tsx`, `edit-user-sheet.tsx`: images sent on Save
- `features/donors/`: list, detail page and form patterns
- `components/shell/nav.ts`, `lib/rbac.ts`, `features/lazy-forms.ts`
- Backend behaviour in tests: `backend/test/integration/vendors.test.ts`

---

## Codex report

**Date:** 2026-12-21

### Summary
Added the Vendors directory, vendor record and add/edit sheet for staff with `vendors:manage`. Project staff can choose one vendor, change it or clear it. They see the vendor name and ID on the project page. The donor portal is unchanged.

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|
| AC1 | Yes | Component tests create a vendor with name and phone, add bank details, copy the account number, replace and remove pictures, confirm switching off and switch back on. The list refreshes after creation. PATCH updates the open record directly to avoid a second audit read. |
| AC2 | Yes | Checked menu and action permissions, both route redirects for a viewer and suppressed requests without permission. The project manager's browser saw only `GET /bff/vendors/options` among vendor calls. |
| AC3 | Yes | MSW fails a CNIC upload then returns 422 on phone and CNIC front. The sheet retains the entries, shows the errors on their fields, retries only the failed upload and reuses the keys after 422. |
| AC4 | Yes | Project tests cover a new project without a vendor, search by ID, duplicate names, a 422, changing or removing a vendor, keeping an inactive vendor and saving when options fail. Browser creation verifies the chosen vendor is saved. |
| AC5 | Yes | Component tests check the reference with and without a management link. Playwright confirms the name and ID on the project manager's project page. |
| AC6 | Yes | No donor portal changes. A regression test gives donor progress a project with extra staff fields and checks for no vendor text, link or request. The donor browser flows pass. |
| AC7 | Yes | Read-only session with `?new=true` gets no sheet, add, edit or switch controls. Record and project links keep the view prefix. |
| AC8 | Yes | Vendor search stays local to the screen. Tests check web storage, the address bar, logging and hover. The audited detail GET happens on the mounted record. A timer test checks signed link renewal and stops it on unmount. |
| AC9 | Yes | Manager Operations added a vendor with all three images. A project manager selected it by ID and inspected the saved project. The directory, record, Add, Edit, CNIC viewer and confirmation passed axe in both themes at both widths. |
| AC10 | Yes | Typechecks, lint and both full suites passed. Updated the route table, screen notes and testing notes in the front-end spec. |

### Files changed
- Routes in `front-end/src/app/(portal)/vendors/` — `access.ts`, `page.tsx`, `loading.tsx`, `[id]/page.tsx` and `[id]/loading.tsx`.
- Navigation and lazy loading in `front-end/src/components/shell/nav.ts`, `front-end/src/proxy.ts` and `front-end/src/features/lazy-forms.ts`.
- Vendor requests, filtering and refresh in `front-end/src/features/vendors/` — `api.ts`, `search-params.ts` and `use-vendors.ts`.
- In `front-end/src/features/vendors/components/` — `vendors-view.tsx`, `vendor-detail-view.tsx`, `vendor-form-sheet.tsx`, `vendor-picture.tsx`, `vendor-labels.tsx` and `vendors.test.tsx`.
- In `front-end/src/features/projects/components/` — `project-vendor-field.tsx`, `project-form-sheet.tsx`, `project-form-sheet.test.tsx` and `project-detail-view.tsx`.
- Browser coverage in `front-end/e2e/` — `01-auth.spec.ts`, `02-workflow.spec.ts`, `03-screens.spec.ts` and `vendor-images.ts`. Also added the directory to `front-end/perf/budgets.spec.ts`.
- `hope-erp/docs/01-frontend.md`, `app_context.md`, `team/handoffs/FE-009-vendors.md` and `team/handoffs/README.md`.

### Tests
- `npm run typecheck -w front-end`, `npm run typecheck -w packages/shared` and `npm run lint -w front-end` passed.
- `npm test -w front-end` passed 432 tests in 55 files, including 16 new tests.
- From `front-end/`, `npx playwright test --max-failures=1` with `NEXT_DIST_DIR=.next/e2e` passed all 39 tests. Vendor coverage is in `01-auth.spec.ts`, `02-workflow.spec.ts` and `03-screens.spec.ts`.
- Extra check `npm run test:perf` in `front-end/` built locally with `NEXT_DIST_DIR=.next/perf-fe009`. All 13 routes exceeded the 170 kB JavaScript budget. The 12 previously measured routes already exceeded it in FE-008. All passed the paint and layout shift budgets.

| Route | Gzipped JS (kB) | LCP (ms) | CLS |
|---|---:|---:|---:|
| /dashboard | 308.7 | 104 | 0.001 |
| /donors | 342.8 | 72 | 0 |
| /donations | 343.6 | 72 | 0 |
| /payments | 342.7 | 68 | 0 |
| /projects | 349.4 | 60 | 0 |
| /vendors | 338.7 | 52 | 0 |
| /allocations | 317.5 | 48 | 0 |
| /receipts | 343.8 | 44 | 0 |
| /reports | 316.5 | 52 | 0 |
| /admin/users | 343.8 | 68 | 0 |
| /admin/lookups | 317.6 | 52 | 0.006 |
| /admin/audit | 338.5 | 376 | 0 |
| /admin/import | 316.8 | 80 | 0 |

### Checked in a browser
Inspected 24 Chromium screenshots of the directory, vendor record, Add and Edit sheets, enlarged CNIC front and switch-off confirmation at 1280×720 and 360×720 in light and dark. Verified the sidebar footer stays in the panel at 720 px. Project assignment was checked by Playwright. Test images were synthetic, with the disposable stack's PUT and GET requests answered by `page.route`. I did not test a physical phone camera, live storage or real documents.

### Deviations from the handoff
No scope changes. Search text stays out of the browser address bar. The directory uses the regular status and cursor parameters. The picker displays matching options in batches of 50. Active screens request fresh links after 4½ minutes and when refocused. The API audits detail reloads as well as the initial visit.

### Requests to Claude
None.

### Questions for the owner
None.

### Found along the way
- Reusing Manager Operations for the existing all-records dashboard test failed at the donor timeline because the project title was absent. Restored the super-admin session there. Moved the existing Manager Operations sign-in and header checks into the serial workflow to reuse that session for vendor creation. Both administrator accounts stay within four sign-ins.
- Axe initially flagged `label-content-name-mismatch` on Choose image. Fixed the accessible names and repeated the checks.
- One full unit run reported `pointer-events: none` on Change role in `edit-user-sheet.test.tsx`. It passed on the complete rerun. No user-management code changed.
