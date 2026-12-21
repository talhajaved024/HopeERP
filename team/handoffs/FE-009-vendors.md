# FE-009 — Vendors: a Vendors screen for managers, and a vendor on projects

| | |
|---|---|
| **Status** | In progress |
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
