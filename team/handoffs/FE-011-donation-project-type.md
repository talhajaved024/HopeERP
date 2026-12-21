# FE-011 — New Donation: Project, then its types, then the project's serial

| | |
|---|---|
| **Status** | Accepted (2026-12-21) |
| **Written by** | Claude Code, 2026-12-21 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | "We also need to add a sub drop down in a cascading filtered data according to the Project selected in the New Donation addition where when project is selected its child project type drop down lookup populates according to its parent project." |
| **Backend** | Done and tested (`app_context.md` entry 2026-12-21, migration `0059`) |
| **Depends on** | FE-010 (do that one first) |
| **Size** | M (1 day) |

## 1. Goal

Staff say what a donation is for the way the club thinks: Project (Water), Project Type (H-Full), and, when known, which project
(`FH00184-026`).

## 2. Decisions already made (owner, 21 Dec)

- Project Type offers only the chosen project's types.
- After the type, staff pick one of the open projects of that type by serial, **or leave it for later**. The donation then
  remembers the project and type.
- Picking a project allocates the whole donation to it, as today.

## 3. API contract

- **`POST /v1/donations`** also takes `projectNameCode` and `projectTypeCode` (codes from `useLookups()`). `projectId` stays as it
  is. 422 on `projectNameCode`, `projectTypeCode` or `projectId` when: the type is missing although the project has types, the
  type belongs elsewhere, or the chosen project record has another title or type.
- **`PATCH /v1/donations/:id`** takes the same two codes; `projectNameCode: null` clears both. It moves no money.
- **`Donation`** has `projectNameCode`, `projectNameLabel`, `projectTypeCode`, `projectTypeLabel` (null when not given).
- **`GET /v1/projects?title=Water&type=H-Full&open=true`**: exact title, exact type, only projects that can receive money.
  Combine with `search` (title or serial) and the usual paging. Both filters use labels, not codes.

I added the four fields to the fixture in `project-manager.test.tsx` so it compiles.

## 4. What to build

### 4.1 New Donation form
- **Project:** the names from `projectNames`, with "No project yet" first.
- **Project Type:** disabled until a project is chosen; then `projectTypesFor(lookups, label)`. One type: selected by itself.
  Several: must be chosen. None: disabled with "This project has no types". Changing Project clears Type and serial.
- **Which project** (optional): only with permission to allocate, once Project and Type are settled. A searchable picker of the
  matching open projects showing the serial, area and funding gap, with "Decide later" first and selected. Load it from the
  server with the filters above and page it. **Today's field shows only the first page of all projects; that must go.**
  If exactly one project matches, still leave "Decide later" selected. When none match: "No open Water, H-Full project yet.
  You can attach the donation later."
- Hint when a project is picked: "The whole donation is allocated to this project." Offer only projects in the donation's
  currency, or show the API's message on the field.
- The review step shows Project, Project Type, and the serial or "Decide later".

### 4.2 Elsewhere
- **Edit donation:** Project and Project Type, same rules. A saved entry that was switched off since stays selected and is not
  sent unless changed. Hint: "This doesn't move money between projects."
- **Donation page:** a "Given for" row, "Water, H-Full", when present.
- **Allocate dialog:** when the chosen donation has a "given for", show it, and offer the matching open projects first. Other
  projects stay possible.
- Donor portal: no change.

## 5. Acceptance criteria

- **AC1** Choosing Water lists only Water's types; changing the project clears the type and the serial.
- **AC2** A project with one type selects it, with several requires one, with none saves without one.
- **AC3** The project picker shows only open projects of that name and type, finds one by serial, and reaches projects beyond the first page.
- **AC4** Saving with "Decide later" keeps Project and Type on the donation and allocates nothing.
- **AC5** Saving with a project allocates the whole donation, and the serial's donor count is current on the next screen.
- **AC6** Without permission to allocate, Project and Type still work and the picker is not there.
- **AC7** API errors appear on the right field and nothing typed is lost.
- **AC8** Edit, donation page and Allocate dialog as in 4.2.
- **AC9** One browser test for the whole flow; the changed form step is in the axe scan, both themes, 1280 and 360 px.
- **AC10** Typecheck, lint, all unit tests and all browser tests pass.

## 6. Out of scope

Creating a project from the donation form, splitting a donation in the form, and changing donations already recorded.

## Codex report

**Date:** 2026-12-21

### Summary
New donation records the project name and type even when allocation waits. Staff with allocation permission can search and page matching open projects by serial. Edit donation can correct the saved choice, the donation page shows it and Allocate gives matching projects priority.

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|
| AC1 | Yes | The dependent fields test selects a serial, changes the name and verifies that only the new name’s types remain. |
| AC2 | Yes | Tests cover one automatic type, a required choice between two, and a successful save with no types. |
| AC3 | Yes | MSW checks title, type, open, cursor and search. A second page supplies the eligible project after a page in another currency. The browser finds a serial by prefix. |
| AC4 | Yes | The browser leaves the only match unselected, checks zero allocated and opens the saved record to verify Water, H-Full. |
| AC5 | Yes | The browser allocates all PKR 325.00 and checks the higher donor count in Projects. |
| AC6 | Yes | A donations-only session saves both codes without a picker or project request. |
| AC7 | Yes | The 422 test returns to Donation, checks the error description on each field and verifies the amount, notes and serial remain. |
| AC8 | Yes | Edit tests preserve switched-off entries and check change and clear requests. The workflow checks Given for on the donation and in Allocate, with the matching option first and another project still available. |
| AC9 | Yes | The new journey and axe checks cover the form and serial picker. The existing Edit donation scan also exercises the changed fields. |
| AC10 | Yes | Both typechecks, lint and the complete unit and browser suites passed. |

### Files changed
- In `front-end/src/features/donations/components/` — `donation-project-fields.tsx`, `donation-project-fields.test.tsx`, `donation-project-picker.tsx`, `new-donation-sheet.tsx`, `edit-donation-sheet.tsx`, `donation-detail-view.tsx`.
- In `front-end/src/features/` — `projects/api.ts`, `projects/hooks/use-matching-projects.ts`, `projects/components/project-form-sheet.test.tsx`, `allocations/components/split-dialog.tsx` and `project-manager.test.tsx`.
- `front-end/e2e/02-workflow.spec.ts`, `front-end/e2e/03-screens.spec.ts`, `hope-erp/docs/01-frontend.md`, `team/handoffs/FE-011-donation-project-type.md`, `team/handoffs/README.md` and `app_context.md`.

### Tests
- `npm run typecheck -w front-end`, `npm run typecheck -w packages/shared` and `npm run lint -w front-end` passed.
- `npm test -w front-end` passed 447 tests in 57 files, including eight new tests.
- From `front-end/`, `npx playwright test --max-failures=1` with `NEXT_DIST_DIR=.next/e2e` passed all 42 tests. The changes are in `02-workflow.spec.ts` and `03-screens.spec.ts`.
- Extra check `npm run test:perf` from `front-end/` with `NEXT_DIST_DIR=.next/perf-fe011` built successfully. Its single budget test failed on JavaScript. All 13 routes were already over 170 kB in FE-009. Paint and layout shift passed on all routes.

| Route | Gzipped JS (kB) | LCP (ms) | CLS |
|---|---:|---:|---:|
| /dashboard | 308.7 | 84 | 0.001 |
| /donors | 342.9 | 64 | 0 |
| /donations | 344.2 | 64 | 0 |
| /payments | 342.6 | 48 | 0 |
| /projects | 350.8 | 368 | 0 |
| /vendors | 338.2 | 48 | 0 |
| /allocations | 318.4 | 40 | 0 |
| /receipts | 343.8 | 44 | 0 |
| /reports | 316.5 | 40 | 0 |
| /admin/users | 343.8 | 56 | 0 |
| /admin/lookups | 318.8 | 44 | 0.019 |
| /admin/audit | 338.5 | 380 | 0 |
| /admin/import | 316.8 | 56 | 0 |

### Checked in a browser
Inspected Chromium screenshots of the Donation step, its open serial picker and Edit donation at 1280×800 and 360×800 in light and dark. The donation page and Allocate were checked by Playwright. Axe included Allocate in all four combinations. The disposable stack had one matching serial. MSW covered multiple pages, currency filtering and 422 errors.

### Deviations from the handoff
None. The picker filters by currency on each page and keeps Load more projects available even if a page has no eligible rows. Changing currency clears the serial. The name and type remain.

### Requests to Claude
None.

### Questions for the owner
None.

### Found along the way
Loading Set number on demand reduced Lookups from 332.7 to 318.8 kB. Compared with the FE-009 measurements, Lookups is up 1.2 kB, Donations 0.6 kB, Allocations 0.9 kB and Projects 1.4 kB. The portal-wide JavaScript budget remains open.
