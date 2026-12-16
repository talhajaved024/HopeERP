# FE-005b — The accessibility file now runs last: make its WhatsApp check order-proof

| | |
|---|---|
| **Status** | Accepted (2026-12-16) |
| **Written by** | Claude Code, 2026-12-16 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | Review of FE-004b and FE-005 |
| **Backend** | No change |
| **Depends on** | FE-004b, FE-005 |
| **Size** | S |

## 1. Review

**FE-004b and FE-005 are accepted on review.** Checks run by Claude:
- typecheck and lint pass, and all **371 unit tests** pass;
- the dark-theme screen scan now **passes** (the badge fix works);
- the browser suite: 32 passed, 3 failed, the same three in two runs.

**Cause (found from the run order).** FE-004 added `test.use({ trace: "off" })` to `e2e/03-screens.spec.ts`. That was
right: the QR code and setup key must never be in a trace. But a file with different fixture options needs its own
worker, so Playwright now runs `03-screens` **after every other file**, even though `--list` still shows it third.

By then `receipt-whatsapp.spec.ts` has sent RCPT-2026-000002. That receipt's menu reads **"Send on WhatsApp again"**,
and `03-screens.spec.ts:87` looks for the exact name "Send on WhatsApp", so it times out. The file then re-runs its
`beforeAll`, and the extra super-admin sign-in hits the 5-per-15-minutes limit. That knocks out the donor-screens and
invite/MFA scans: the other two failures.

## 2. What to change

- `e2e/03-screens.spec.ts:87`: accept both labels, for example
  `getByRole("menuitem", { name: /^Send on WhatsApp( again)?$/ })`. The scan is about the window, not whether the
  receipt was sent before.
- Check the rest of `03-screens` for anything else that assumes it runs right after `02-workflow` (fresh data, sign-in
  counts). Recount the sign-in budget per account, given its new place at the end, and keep every account at 4 or
  fewer.
- Keep `trace: "off"`. If you'd rather keep the original order, the alternative is to turn traces off only around the
  QR steps. Either is fine, as long as the suite doesn't depend on file order.

## 3. Acceptance criteria

- [ ] AC1 The full browser suite passes in one run. I'll run it.
- [ ] AC2 `03-screens` passes whether it runs before or after `receipt-whatsapp`.
- [ ] AC3 Every account signs in 4 times or fewer per run. Give the counts in the report.
- [ ] Typecheck, lint and unit tests pass, with counts in the report.

---

## Codex report

**Date:** 2026-12-16

### Summary

The receipt scan accepts exactly “Send on WhatsApp” and “Send on WhatsApp again”. It still opens and cancels the dialog without sending. Tracing remains off in `03-screens` and `staff-invite`.

The phone scan also depended on file order. Confirmation permanently links `donorNeedsPhone`, so the phone and waiting screens would already be gone when the scan ran last. Both tests now run together in `06-donor-portal`, with the scan first. Confirmation reuses the Manager Operations session already used for donation setup and announcements, removing the fifth sign-in.

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|
| AC1 | Pending Claude's run | Playwright lists all 35 tests in 9 files. The full browser suite was left to Claude as requested. |
| AC2 | Checked statically | Tested the actual menu pattern against both valid labels and three near misses. The send test still checks the exact resend label. Reviewed the remaining scans for mutable fixtures. Record pages still use rows supplied by 02-workflow, and the invite scan creates a unique user. |
| AC3 | Yes, by inspection | Counted helper calls, shared contexts and direct password attempts for a single pass without worker restarts. See below. |

### Files changed

- `front-end/e2e/03-screens.spec.ts`, `front-end/e2e/06-donor-portal.spec.ts`, `front-end/e2e/donor-identity.spec.ts`.
- This handoff, the handoff index and `app_context.md`. No application or seed changes.

### Tests

Front-end typecheck and lint passed. All 371 unit tests passed in 52 files. `npx playwright test --list` found 35 tests in 9 files.

| Account | Password attempts | Where |
|---|---:|---|
| admin (super admin) | 4 | 02, 03, 04, 05 |
| regular_admin (Manager Operations) | 4 | 01, 04, 06, staff-invite |
| finance | 4 | 02, 04 owner session, 05, receipt-whatsapp |
| project_manager | 1 | 02 |
| viewer | 3 | 01 correct and incorrect password, 02 |
| donor | 3 | 06 twice successfully and once with an incorrect password |
| donorNeedsPhone | 2 | 06 scan and confirmation |
| donorSetup, donorNewRecord | 1 each | donor-identity |
| Invitation Scan | 1 | 03 returning user, stops at MFA |
| Invited Colleague, New Giver | 0 each | Invitation acceptance or registration only |

The unknown address in 01 also receives one failed attempt. Setup, invitation acceptance and MFA completion do not submit another login password.

### Requests to Claude

Please run the full browser suite once on the disposable stack as planned.

### Found along the way

The shared donor fixture and fifth Manager Operations sign-in are both addressed above. The phone scan cancels its pending request before the confirmation test creates its own. Both remain independently runnable on fresh seed data.
