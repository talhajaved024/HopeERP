# FE-011 — New Donation: Project, then its types, then the project's serial

| | |
|---|---|
| **Status** | Ready |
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
