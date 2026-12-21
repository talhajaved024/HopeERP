# FE-010 — Project serials: the counts and each type's serial in Lookups

| | |
|---|---|
| **Status** | Ready |
| **Written by** | Claude Code, 2026-12-21 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | "Regarding the project code let's continue with "FH01178-026", this series respective to its project type and the count of donors incremented upon the donors attachment to the project." |
| **Backend** | Done and tested (`app_context.md` entry 2026-12-21, migrations `0057` and `0058`) |
| **Depends on** | FE-008, FE-009 (accepted) |
| **Size** | S (half a day) |

## 1. Goal

Projects get the serial the club already uses in Excel. The API gives it, continuing from Excel (last used: FH 183, FM 1060,
FS 50). The portal needs a place to see and raise these counts, and to say which types use which serial. Read `hope-erp/docs/project-serials.md` first.

## 2. Decisions already made

- `FH01178-026`: FH, 01 donor, number 178, year 2026. H-Full and H-Half share `FH`, M-Full and M-Half share `FM`, Solar has `FS`.
- The donor count changes by itself as donors are attached. The number never changes.
- Other types keep `HP-2026-0001`.
- The format `FHF-00-0178-2026-Q4` is for later. **Don't build or mention it in the portal.**

## 3. API contract (`packages/shared/src/project-serials.ts`)

| Route | Permission | Notes |
|---|---|---|
| `GET /v1/admin/project-series` | `users:manage` | `{ data: ProjectSeriesInfo[] }`: always H, M, S |
| `PATCH /v1/admin/project-series/:code` | `users:manage` | `projectSeriesUpdateSchema` (`{lastNumber}`, 0 or more) → `ProjectSeriesInfo`. 422 on `lastNumber` below `highestUsed` |

- **Types:** `LookupItem.serialSeries` and `ProjectTypeOption.serialSeries` are `"H" | "M" | "S" | null`.
  `POST` and `PATCH /v1/admin/lookups/project_types` accept `serialSeries`. Left out on POST, the API takes it from the name
  (`serialSeriesFor`). A change affects only projects added later.
- **Projects:** `POST /v1/projects` and `PATCH` can answer 422 on `projectType`, for example when a project with a serial would leave
  its series. Show the API's message on the Type field.
- **`projectCode` can now change** while a project is open. Use `id` for links and keys. Never build or parse a serial in the portal.

I added `serialSeries: null` to three test fixtures so they compile.

## 4. What to build

### 4.1 Admin → Lookups → Projects: "Project serials"
- A compact section with three rows: `FH` H-Full and H-Half, `FM` M-Full and M-Half, `FS` Solar. Each shows the last number used
  and the next serial (`nextSerial` from the API). Both are nullable: show "Not entered yet" for null.
- **Set number** opens a small dialog with one field, "Last number used", and the hint "The next project gets the number after
  this one." An empty field is an error, not 0. After saving, show the new next serial.
- Reload the section when it opens: other people add projects.

### 4.2 Add type and Edit type
- Add a **Serial** select: "None (HP-…)", "FH", "FM", "FS". For a new type, follow `serialSeriesFor(name)` until the user picks
  one. In Edit, show the saved value and the hint "Applies to projects added from now on."
- The type's row shows its serial (for example a small `FH` label). Types without one show nothing extra.

### 4.3 Project form and codes on screen
- Show the 422 messages above on the Type field and keep everything typed.
- After allocating a donation, the project's code must be current on every screen that shows it (project page, projects list and
  board, allocations, donation page). Check that the queries are refreshed.
- Check that places sized for `HP-2026-0001` also fit `FH101178-026` at 360 px.

## 5. Acceptance criteria

- **AC1** An administrator sees the three series and raises a number; the next serial appears without a page reload.
- **AC2** An empty, negative or fractional number is refused in the form; a number below one in use shows the API's message on the field.
- **AC3** Add type suggests the serial from the name, the user can change it, and Edit saves it. Rows show it.
- **AC4** Without `users:manage`, and in read-only views, nothing here can be changed.
- **AC5** Moving a project out of its series shows the API's message on Type and keeps the form.
- **AC6** After allocating a new donor's donation, the project page shows the higher donor count without a manual reload.
- **AC7** One browser test: raise a number, link or add a type with a serial, add a project, see `F…00…`, allocate a
  donation, see `F…01…`. The new dialog and section are in the axe scan, both themes, 1280 and 360 px.
- **AC8** Typecheck, lint, all unit tests and all browser tests pass.

## 6. Out of scope

Changing codes of existing projects, the future format, importing serials from Excel, and receipts already issued.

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
