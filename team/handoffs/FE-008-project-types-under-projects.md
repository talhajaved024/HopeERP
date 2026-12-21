# FE-008 — Lookups: project types belong to a project

| | |
|---|---|
| **Status** | Ready |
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
