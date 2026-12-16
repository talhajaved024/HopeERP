# FE-004b — Red count badges are too faint in dark theme

| | |
|---|---|
| **Status** | Accepted (2026-12-16) |
| **Written by** | Claude Code, 2026-12-16 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | Review of FE-004 |
| **Backend** | No change |
| **Depends on** | FE-004 |
| **Size** | S |

## 1. Review of FE-004

**FE-004 is accepted on review.** Checks run by Claude:
- typecheck and lint pass, and all **352 unit tests** pass;
- **browser suite: 29 passed, 3 failed, 3 did not run.**

Every staff sign-in in the suite used the new digit boxes, and the first-time setup found the QR code
by its alt text. Both work.

All three failures come from **one defect that isn't from FE-004**:

> `03-screens` "every signed-in screen passes axe in the dark theme": **color-contrast 3.67:1** on
> the notification bell's count badge (`notification-bell.tsx:77`, `bg-danger-solid … text-white`),
> on 18 screens.

In dark theme, `--danger-solid` is plain `--color-coral-500` (`globals.css`, dark block). With white
9 px text, that gives 3.67:1, below the 4.5:1 minimum. Light theme mixes in black and passes.

The other two failures are knock-on effects. After the failure the serial file re-ran its
`beforeAll`, so the super admin signed in again, hit the 5-per-15-minutes limit ("Too many sign-in
attempts…"), and the WhatsApp-window and record-page scans couldn't sign in.

## 2. What to change

- Make white text on `--danger-solid` reach **at least 4.5:1 in dark theme**, for example by darkening
  the dark-theme value the way the light theme does. This also covers the donor announcements badge
  (`donor-announcements.tsx:84`) and `Button variant="danger"`, which use the same token. Check them
  too.
- Nothing else.

## 3. Acceptance criteria

- [ ] AC1 The full browser suite passes in one run. I'll run it, since `spawn EPERM` still blocks you.
- [ ] AC2 The bell badge, the donor announcements badge and danger buttons are ≥ 4.5:1 in both themes.
      Give the computed ratios in the report.
- [ ] Typecheck, lint and unit tests pass, with counts in the report.

---

## Codex report

**Date:** 2026-12-16

### Summary

Removed the dark override of `--danger-solid`. Both themes now use the same 82% coral and 18% black OKLab mix. The general danger colour is unchanged.

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|
| AC1 | Pending owner run | The handoff assigns the full browser run to Claude. |
| AC2 | Yes, calculated | Inspected all three white-on-danger consumers. The staff bell, donor announcement count and enabled danger button each give 5.83:1 in light and 5.83:1 in dark. The button at 110% hover brightness gives 5.00:1 in both themes. |

### Files changed

- `front-end/src/styles/globals.css`, the handoff report, index and `app_context.md`.

### Tests

- Front-end typecheck and lint passed. All 352 unit tests passed in 49 files.
- Calculated WCAG relative luminance against white using the unrounded mix of #F43F5E and black. Rounded to 8-bit sRGB, #BB2E46 gives 5.85:1. Browser axe confirmation remains pending.

### Requests to Claude

Please rerun the full suite, including the dark screen scan.

### Found along the way

The same token covers all three controls. No component changes were needed.
