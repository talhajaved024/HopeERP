# FE-021 — Our own controls everywhere: dropdowns, calendars, checkboxes and the rest

| | |
|---|---|
| **Status** | Ready |
| **Written by** | Claude Code, 2026-12-23 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | "I see a lot of static html components used in the application which I don't like at all. We need to use the UI components for lookups, calendars and other static html components … from our UI that we are following" |
| **Backend** | No API, database or shared contract change |
| **Depends on** | FE-019 accepted and committed. FE-020 comes **after** this one and uses these controls |
| **Size** | L |

## 1. Goal

No control in the portal looks or behaves like the browser's own. Every dropdown, calendar, checkbox, radio, switch,
slider and progress bar comes from `components/ui`, built on Radix (`radix-ui`, already installed), looks like HOPE Club
in both themes, and works the same in every browser. Staff, donor, vendor, public and sign-in pages are all included.

## 2. Decisions already made

- **Radix stays our UI library**, with our own kit in `components/ui`. No second library, no copied theme.
- This **replaces the earlier choice** of a native `<select>` (the comment in `components/ui/select.tsx`). Its three reasons
  still have to be answered: CSP, React Hook Form and phones (§4).
- **Calendar:** Radix has none. Add `react-day-picker`, exact version **10.0.3** (MIT; brings `date-fns` and `@date-fns/tz`). **Approved by the owner on
  2026-12-23.** It is the only new direct dependency. Style it with our tokens through `classNames`; don't import its stylesheet.
- **Security comes first (owner: "we cannot compromise on security").** The CSP is not relaxed for any control: no `'unsafe-inline'` for style elements, no new origin.
  If a library can't work under it, stop and tell Claude, who will choose another.
- **Checked by Claude, 2026-12-23,** in Chromium under the policy `lib/csp.ts` builds for production: Radix Select, Popover, Checkbox, Switch, RadioGroup, Slider,
  Progress, Collapsible, cmdk and `react-day-picker` all work with nothing blocked **when Select's viewport has the nonce** and `__webpack_nonce__` is set, as
  `app/providers.tsx` already does. Without them the browser blocks Radix Select's styles. The calendar needs no exception and is about 21 kB gzipped by itself. `npm audit`: 0 findings.
- **Dates can still be typed.** Finance types many dates a day; a calendar alone would slow them down.
- **Only the controls change.** Same fields, order, defaults, wording, permissions, URL parameters and request bodies.

## 3. API contract

None. A request body that changes because of this handoff is a defect.

## 4. What to build

### 4.1 The kit (`components/ui/`), first, each with its own tests

| Component | Built on | Replaces today (counted 2026-12-23, including FE-019's work in progress) |
|---|---|---|
| `select.tsx` | Radix Select | the native select: 42 uses |
| `combobox.tsx` (extend it) | existing cmdk + Popover | long or growing lists, see 4.2 |
| `date-picker.tsx`, `calendar.tsx` | Popover + react-day-picker | `type="date"`: 15 fields |
| `checkbox.tsx`, `switch.tsx` | Radix Checkbox, Switch | recovery codes, "Email the PDF", user Active |
| `radio-group.tsx` | Radix RadioGroup | New donation, Import (2), submission review (2), Invite user |
| `slider.tsx` | Radix Slider | allocation share, project progress, before/after compare |
| `progress.tsx` | Radix Progress | payment proof upload, `project-uploads/upload-picker.tsx` |
| `collapsible.tsx` | Radix Collapsible | `<details>`: two-step setup, dashboard figures, Import |
| `input.tsx` | our Input | `type="number"` (4) without browser arrows; `type="search"` (4) with our own clear button |
| `tooltip.tsx` (exists) | Radix Tooltip | browser `title="…"` tooltips on HTML elements: Hidden contacts, cut-off file names. The text must also be reachable by keyboard and touch |

Search again when you start; the list above is a starting point, not the limit.

**Stay as they are:** hidden `<input type="file">` behind our own button, `<video controls>`, the PDF frame, `<fieldset>`, `<table>`,
text inputs and textareas (already ours). Browsers offer no replacement for the file window itself.

### 4.2 Dropdown or searchable list

- **Select:** short, fixed lists: status, gender, currency, stage, role, scope, Paid Via, sender number, block duration.
- **Searchable (Combobox):** lists that grow or are long: project names and types, projects, a donor's donations, campaigns, sources, audit actions.
  Extend the existing Combobox so it can also filter a list that is already loaded. Don't write a second one.
- Keep each option's current text, order, switched-off marks and "saved value no longer in the list" behaviour.

### 4.3 Date field

- Text field plus a calendar button. Shows and accepts `23/12/2026`, **day first, always**; also accepts `23 Dec 2026`.
- The value in forms, URLs and requests stays the **`YYYY-MM-DD` string**. Never pass it through `toISOString()` or a local-time `Date`: that moves
  the day in some time zones. "Today" stays `todayIsoDate()` (the user's own day, on purpose: donors can be abroad). Week starts on Sunday.
- Calendar: month and year can be chosen directly (old donations go back years), Today, and Clear where the field is optional. Days outside `min`/`max` are disabled.
- An unreadable or out-of-range date keeps the typed text, shows an error on the field and blocks Save. It is never silently sent as empty.
- Filters keep their rules: absent = current month, `any` = no limit. A filter changes the list when a full valid date is entered or picked, not on every key.
- Load the calendar on first open (`next/dynamic` or `lazyOnOpen`).

### 4.4 Known traps

1. **CSP, production only.** Radix Select's viewport renders a `<style>` element. Give it the page nonce (its `nonce` prop; see `app/providers.tsx`
   for where the nonce is). The dev server and the browser tests allow inline styles, so **they will not show this fault**. Check on a production build.
2. **Empty values.** Radix refuses an item with value `""`, and we use `""` for "All sources", "No project yet", "Not set". Hide that inside the kit: screens keep using `""`.
3. **React Hook Form.** `register` no longer works for these: use `Controller`. Keep `disabled`, dirty state (unchanged fields are not sent), `reset` after "load the latest
   details", `valueAsNumber`/`null` conversions, and focus on the first field with an error.
4. **Options that arrive after the value.** A saved value must survive while its list loads; Radix may report `""` meanwhile. Test this on the edit forms.
5. **Inside sheets and dialogs:** the list opens above them (`z-[60]` like Popover), isn't cut off, scrolls, and Escape closes only the list.
6. **Labels.** `Field` passes `id`, `aria-invalid`, `aria-describedby`; several filters wrap the control in a `<label>`. The accessible name must stay the same.
7. **Sliders save on release** (project progress), not on every step, by mouse, touch and keyboard.

### 4.5 Phones, keyboard, looks

- Keyboard: arrows, Home/End, type-ahead, Enter, Escape, and arrows/Page Up/Page Down in the calendar. Visible focus ring.
- At 360 px: lists and calendar stay inside the screen. In the vendor, donor and public pages controls are at least 44 px high and the text 16 px, as today.
- Same height, border, radius, focus and error look as `Input`. Semantic tokens only, icon and text for chosen items, subtle motion that respects reduced motion.

### 4.6 Keep it that way

- ESLint: refuse `<select>`, `<progress>`, `<details>`, and `<input>` of type date, checkbox, radio, range or number outside `components/ui`, with a message naming our component.
- `front-end/AGENTS.md`: a short table in §9 of which control to use when, and `react-day-picker` in §1.

### 4.7 Two leftovers from the FE-019 review (the only behaviour changes in this handoff)

1. **An open video keeps its link.** Pages read their lists again (every 5 seconds while a file is prepared) and links change every 5 minutes, which
   stops a playing video. While a viewer is open, keep the link it was opened with; take the new one only when the video fails to load.
   Vendor project, staff project page, Review and donor portal.
2. **Review one after another.** After approving or rejecting in the open viewer, go to the next waiting file instead of closing; close after the last one.
   A selection made in the grid stays, without the file just decided.

### Order of work

Kit → money forms (donation, payment, receipt, allocation) → projects, donors, vendors, users → filters → donor, vendor and public pages → lint rule. Run the unit tests after each step.

## 5. Acceptance criteria

- [ ] AC1 The new lint rule passes with no exceptions outside `components/ui`, other than those listed in 4.1.
- [ ] AC2 Every dropdown and date field opens our own list or calendar, in both themes, at 1280 and 360 px.
- [ ] AC3 New donation, Record payment, Correct payment, Edit donation, Project form and the public donation form send the same request bodies as before. Tests compare them, including optional fields left empty and unchanged fields on edit.
- [ ] AC4 A date can be typed or picked; the stored day is right with the computer's clock in Karachi, London and Los Angeles (unit test with `TZ`). Wrong dates block saving with an error.
- [ ] AC5 Filters, "All dates", links with filters in the address, and Back work as before.
- [ ] AC6 Edit forms keep a saved value whose list loads later or no longer contains it.
- [ ] AC7 Everything can be done with the keyboard alone; Escape in an open list or calendar doesn't close the sheet.
- [ ] AC8 On a **production build**, opening a dropdown, a searchable list and a calendar gives no CSP message in the console. Say in the report how you checked.
- [ ] AC9 The accessibility scan also covers an open dropdown, an open searchable list and an open calendar, in both themes at 1280 and 360 px.
- [ ] AC10 JavaScript per route before and after is in the report (`npm run test:perf`). The calendar isn't in any route's first load.
- [ ] AC11 A playing video goes on when its list is read again with new links. After a decision in the viewer the next waiting file opens (4.7).
- [ ] Typecheck, lint, unit tests and the full browser suite pass. No test is removed or weakened to get there; use one shared helper for choosing an option or a date (`src/test/`, `e2e/helpers.ts`).
- [ ] `01-frontend.md`: replace the line on native calendar icons and describe the kit.

## 6. Out of scope

- New fields, filters, wording or page layouts. Date range picker in one control. Urdu or right-to-left. FE-020.

## 7. Pointers

- `components/ui/{select,input,combobox,popover,form}.tsx`, `features/donors/components/donor-combobox.tsx`, `features/projects/components/project-vendor-field.tsx`
- `lib/date-range.ts`, `lib/format.ts` (`todayIsoDate`, `formatDate`), `app/providers.tsx`, `lib/csp.ts`
- Tests that use native controls now: 10 unit test files (`selectOptions`) and 17 `selectOption` calls in `e2e/`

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
