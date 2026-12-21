# FE-008 — Lookups: project types belong to a project

| | |
|---|---|
| **Status** | Accepted (2026-12-21) |
| **Written by** | Claude Code, 2026-12-21 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | "One more thing the Project is the parent and Project type will be the child so they are linked we need to redesign this lookup change in Lookup Tab." |
| **Backend** | Done and tested (`app_context.md` entry 2026-12-21, migration `0055`) |
| **Depends on** | FE-007 (accepted) |
| **Size** | M (about 1 day) |

## 1. Goal

Projects and Project Types were two unrelated lists, so any type could go with any project. Now each type belongs to one
project. Show that in Admin → Lookups, and offer only the chosen project's types in the project form.

## 2. Decisions already made

- **One parent each.** Two projects may each have a type with the same name; they are separate entries.
- **A project with types needs one; a project without types is saved without one** (owner, 21 Dec).
- **The project in the list** is the *name* (Water, Gaza…), not one project record (HP-2026-0001).
- **A type nobody has linked yet** (`projectCode: null`) isn't offered for any listed project. An administrator links it.
- A type can move to another project. It can't be unlinked or deleted. Existing project records keep their type.
- Switching a project off hides it from the form, and its types with it. The types keep their own on/off setting.

## 3. API contract

- `GET /v1/lookups`: each entry of `projectTypes` now has `projectCode: string | null` (`ProjectTypeOption`).
- **Use the shared helper `projectTypesFor({ projectNames, projectTypes }, title)`** (`packages/shared/src/lookups.ts`),
  the same rule the API enforces:
  - a list: one must be chosen;
  - `[]`: the project has no types, leave it empty;
  - `undefined`: the title isn't in the list (an older project): any type is accepted, and one is needed.
- `Project.projectType` and the donor portal's project type are now `string | null`.
- `POST /v1/projects`, `PATCH /v1/projects/:id`: `projectType` may be left out or `null`. 422 on `projectType` when it is
  missing, or isn't one of the project's types. Checked only when the title or type changes.
- `GET /v1/admin/lookups/:list`: every item has `projectCode` (null for the other lists).
- `POST /v1/admin/lookups/project_types`: needs `projectCode`. 422 on `projectCode`; 409 on `label` when that project
  already has the name.
- `PATCH /v1/admin/lookups/project_types/:code`: `projectCode` moves the type to the end of the new project's list. Same
  errors.
- `sortOrder` counts within a project.

I made three one-line changes in `front-end/` so it compiles: `project-form-sheet.tsx` (`?? undefined`), and the fixtures in
`src/test/lookups.ts` and `lookups-view.test.tsx`. Change them freely.

## 4. What to build

### 4.1 Admin → Lookups
- Tabs: **Projects**, **Paid Via**, **Source**. The Project Type tab goes away; an old link with `?tab=project_types`
  opens Projects.
- The Projects tab shows each project with its types underneath:

  ```
  Projects                                                   [+ Add project]
  ▾ Water            2 types     In use        ↑ ↓  Edit  Switch off
       Water Bottles             In use        ↑ ↓  Edit  Switch off
       Water Pump                In use        ↑ ↓  Edit  Switch off
       [+ Add type]
  ▸ Gaza             No types    In use        ↑ ↓  Edit  Switch off
  ```

  - Each project opens and closes with a real button (`aria-expanded`, `aria-controls`). Projects with types start open.
  - "Add type" sits inside its project, which is already chosen: the dialog says "Add a type to Water".
  - Types move up and down within their project only.
  - A project without types says: "No types yet. Projects with this name are saved without a type."
  - Under a switched-off project, show its types muted, with "Not offered while <project> is switched off".
- **Edit type**: Name, and a **Project** dropdown (all projects; mark switched-off ones) to move it. Show the API's `label`
  and `projectCode` errors on their fields.
- **Not linked yet**: only when such types exist, a section above the projects: "These types don't belong to a project yet,
  so the project form doesn't offer them." Each row has "Choose project", which opens the Edit dialog.
- At 360 px the indentation and actions must still fit. Use the ⋯ menu for the row actions if they don't.
- The intro text says that a type belongs to a project.

### 4.2 Project form (`project-form-sheet.tsx`)
- The Type list depends on the Title, through `projectTypesFor`:
  - no title chosen: disabled, "Choose a project first";
  - a list: required, only those types;
  - `[]`: disabled and empty, with the hint "Water has no types" (its own name), and sent empty;
  - `undefined` (an older project): offer the current type and all types, as today.
- Changing the title clears a type that doesn't belong to the new title. If the new project has exactly one type, choose it.
- **Editing an existing project** whose title hasn't changed keeps its current type as an option, even when that type was
  moved or switched off since.

### 4.3 Projects without a type
No stray separators, blank badges or the word "null" in: the New donation sheet (hint and review), the project board, list,
page and map, and the donor portal (`donor-parts.tsx`).

## 5. Acceptance criteria

- **AC1:** Projects shows every type under its own project. Adding, renaming, moving within the list, moving to another
  project, and switching on and off all work and refresh the screen and the forms.
- **AC2:** `?tab=project_types` opens Projects.
- **AC3:** Types that aren't linked appear in "Not linked yet" and move under their project once linked. Without any, the
  section isn't there.
- **AC4:** The project form behaves as in 4.2 for all four cases, and for editing an existing project.
- **AC5:** A project without a type displays cleanly on every screen in 4.3.
- **AC6:** In a read-only view, no add, edit, move or switch actions (as today).
- **AC7:** Unit tests for AC1–AC6. Update `e2e/02-workflow.spec.ts`: the administrator adds the project **and a type under
  it**, and the project manager's form offers that type. **This test fails until you change it**, because a type now needs a
  project.
- **AC8:** The new Projects tab and the Edit type dialog are in the accessibility scan (light and dark, 1280 and 360 px).
- **AC9:** Typecheck, lint, all unit tests and the browser suite pass.

## 6. Out of scope

- Types for donations, or filtering the Projects screen by project name.
- Changing the type of existing project records.

## 7. Pointers

- `front-end/src/features/lookups/components/lookups-view.tsx` (`TABS`, `ItemsTable`, `ItemDialog`, `move`)
- Backend behaviour in tests: `backend/test/integration/sheet-lookups.test.ts`, "a project type belongs to a project".

---

## Codex report

**Date:** 2026-12-21

### Summary
Administrators manage types under a project name in Projects. They can link a type, move it or change its order within a project. The form uses `projectTypesFor` to decide which types to offer and when one is required. Existing records keep their saved values. Staff and donor views omit missing types.

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|
| AC1 | Yes | Lookup tests cover adding, renaming, moving between parents, ordering across gaps, switching off and on, field errors and refresh. Playwright follows a new type into the project manager’s form. |
| AC2 | Yes | Unit and browser tests open `?tab=project_types` and find the grouped Projects view. |
| AC3 | Yes | Linked a previously unassigned type in a component test and checked that the empty section disappears. |
| AC4 | Yes | Form tests cover no title, one or multiple choices, no types, older titles, equal labels under different parents, moved types and saved empty values. MSW verifies the POST and PATCH bodies. |
| AC5 | Yes | Component tests cover the donation hint and review, grid, board, details, map list and donor progress. The grid already filters missing values and the map uses the project title, code and status. |
| AC6 | Yes | In the read-only test only the two project disclosure buttons remain, including when there is a type to link. |
| AC7 | Yes | 15 additional unit tests and the updated administrator and project manager workflow. |
| AC8 | Yes | Axe checks on Projects and Edit type plus a width check on the Water group in light and dark at 1280 and 360 px. The phone test opens Edit from the row menu. |
| AC9 | Yes | Both typechecks, lint, the full unit suite and the full browser suite passed. |

### Files changed
- Lookup data and lazy loading in `front-end/src/components/shell/lookups-context.tsx` and `front-end/src/features/lazy-forms.ts`.
- In `front-end/src/features/lookups/components/`, changed `lookups-view.tsx` and `lookups-view.test.tsx`. Added `project-groups.tsx` and `project-type-dialog.tsx`.
- In `front-end/src/features/projects/components/`, changed `project-form-sheet.tsx`, `project-board.tsx` and `project-detail-view.tsx`. Added `project-form-sheet.test.tsx`.
- Missing type display in `front-end/src/features/donations/components/new-donation-sheet.tsx` and `front-end/src/features/donor-portal/components/donor-parts.tsx`.
- Browser and performance checks in `front-end/e2e/02-workflow.spec.ts`, `front-end/e2e/03-screens.spec.ts` and `front-end/perf/budgets.spec.ts`.
- `hope-erp/docs/01-frontend.md`, `app_context.md`, `team/handoffs/FE-008-project-types-under-projects.md` and `team/handoffs/README.md`.

### Tests
- `npm run typecheck -w front-end`, `npm run typecheck -w packages/shared` and `npm run lint -w front-end` passed.
- `npm test -w front-end` passed all 416 tests in 54 files.
- From `front-end/`, `npx playwright test --max-failures=1` passed all 37 browser tests on the disposable stack with `NEXT_DIST_DIR=.next/e2e`.
- Extra check `npm run test:perf` in `front-end/` built locally with `NEXT_DIST_DIR=.next/perf-fe008`. The budget test failed on JavaScript size for all 12 routes. The 11 routes measured in FE-007 already exceeded 170 kB. Added Lookups to measure this screen. All routes passed LCP and CLS.

| Route | Gzipped JS (kB) | LCP (ms) | CLS |
|---|---:|---:|---:|
| /dashboard | 309 | 88 | 0.001 |
| /donors | 343.1 | 108 | 0 |
| /donations | 343.9 | 44 | 0 |
| /payments | 342.9 | 40 | 0 |
| /projects | 350.1 | 48 | 0 |
| /allocations | 317.8 | 40 | 0 |
| /receipts | 344.1 | 44 | 0 |
| /reports | 316.8 | 48 | 0 |
| /admin/users | 344 | 48 | 0 |
| /admin/lookups | 317.9 | 44 | 0.006 |
| /admin/audit | 338.9 | 356 | 0 |
| /admin/import | 317.1 | 56 | 0 |

### Checked in a browser
Inspected Chromium screenshots of Projects in Admin → Lookups and Edit type in light and dark at 1280×800 and 360×800. Repeated the automated checks after lazy-loading the dialog. Used the disposable stack. The project manager workflow was automated. Missing-type displays were checked with component tests, including the map list with MapLibre stubbed.

### Deviations from the handoff
None. Returning to the original title restores its saved type. When changing to a different project with multiple choices, the form asks again even if the same label exists under both names. The type entries belong to separate projects.

### Requests to Claude
No blockers. A future API operation that swaps two positions in one transaction would prevent a partially applied reorder.

### Questions for the owner
None.

### Found along the way
The existing API saves order one entry at a time. A failure between updates can leave a tie. The screen reloads the saved order after errors and gives tied entries distinct positions when they are swapped. No API changes or new dependencies.
