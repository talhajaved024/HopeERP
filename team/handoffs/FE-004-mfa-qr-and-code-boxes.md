# FE-004 — Two-step verification: a QR code to scan, and one box per digit

| | |
|---|---|
| **Status** | Accepted (2026-12-16) |
| **Written by** | Claude Code, 2026-12-16 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | "to add a 2factor MFA user also needs to see a qrcode where they can scan that qr … currently the mfa is a plain text input need it more modern like single digit boxes and if last digit entered is correct it takes user to the main dashboard" |
| **Backend** | Done: `POST /auth/mfa/enroll` now also returns `qrCode` |
| **Depends on** | — |
| **Size** | M |

## 1. Goal

The two-step verification screen (`/mfa`, `src/features/auth/components/mfa-flow.tsx`) is used in two
cases:
- **First-time setup.** The user adds HOPE Club ERP to an authenticator app. Today they have to type a
  32-character key. From now on they **scan a QR code**, and the typed key stays as a fallback.
- **Every staff sign-in.** The user types the 6-digit code. Today this is one plain text field. From
  now on it is **six single-digit boxes**. The code is **checked as soon as the sixth digit is
  entered**, without pressing a button, and a correct code takes the user straight to where they were
  going (the dashboard by default).

## 2. Decisions already made (don't reopen)

- **The QR code is made on the server.** No QR library goes into the portal. The API returns it as an
  SVG `data:` URI. The portal's CSP already allows `data:` images (`csp.ts`, `img-src`).
- **The QR code holds the secret**, just like the setup key. It is shown only on the setup screen, held
  only in memory (React Query data, as today), and never logged, cached or persisted. Treat it exactly
  like `secret`.
- **Recovery codes are still shown after the first setup.** This is the one exception to "straight to
  the dashboard". After a correct first code, the existing `RecoveryCodes` screen appears (the codes
  are shown once, then never again). Then it goes to the dashboard. At every later sign-in, a correct
  code goes straight through.
- **Recovery codes still work at sign-in.** A user who has lost their phone signs in with a recovery
  code (`abcde-12345`). The digit boxes can't hold one, so add a link under the boxes: **"Use a
  recovery code instead"**. It swaps the boxes for a single text field (the current input, which
  already accepts both formats). A second link, "Use the authenticator app", swaps back. Show it only
  at sign-in, never during first-time setup (there are no recovery codes yet).
- **Wrong attempts are limited by the API:** 10 per account per 15 minutes (`limitMfa`). Automatic
  submission must not resubmit the same wrong code by itself. Submit once per completed six digits.
  After a wrong code, clear the boxes and focus the first one.

## 3. API contract (built and tested)

`packages/shared/src/auth.ts`, `MfaEnrollResponse`:

```ts
{
  ticket: string;
  secret: string;
  otpauthUrl: string;
  qrCode: string; // NEW: "data:image/svg+xml;base64,…": the otpauthUrl as a QR code
}
```

The QR code is dark navy (`#0A2A5C`) on white, with a 1-module white margin. Most authenticator apps
read only dark-on-light codes, so in dark theme keep it on a white tile (for example
`bg-white p-3 rounded-…`). Never invert it or apply a theme filter.

Nothing else changed: `POST /auth/mfa { ticket, code }`, the error answers and `mfaCodeSchema` are the
same as before.

## 4. What to build

### 4.1 First-time setup (`EnrollmentDetails`)

1. Step 1: "Open an authenticator app (Google Authenticator, Microsoft Authenticator…) and **scan this
   QR code**."
2. The QR code, about **184 px** square, on its white tile, centred. Give it
   `alt="QR code to add HOPE Club ERP to your authenticator app"`. Show a skeleton square of the same
   size while the enrolment request loads, so the layout doesn't jump.
3. Under it, a disclosure (closed by default): **"Can't scan it? Enter a setup key instead"**. It
   reveals the existing key block (grouped key, copy button, `data-testid="mfa-secret"`, unchanged)
   and the existing "On this device? Open in your authenticator app" link. On a phone, people can't
   scan their own screen, so this fallback matters. Keep it one tap away.
4. Step 3: "Enter the 6-digit code the app shows." Then the digit boxes (4.2).
5. Remove the "Verify and finish setup" button's role as the only way to submit (see 4.2).

### 4.2 The six digit boxes (a reusable `OtpInput` component)

Build it as one component in `src/components/ui/`, so the donor portal or other screens can use it
later.

- **Six boxes in a row**, each a single digit, large and centred: at least 44×52 px, with the
  monospace digit font. They must fit at **360 px**, so shrink the gap rather than wrap. Use a small
  separator between box 3 and box 4 (`123 456`), as most authenticator apps display the code that way.
- **Typing:** a digit fills the box and moves the focus on. Anything that isn't a digit is ignored.
- **Backspace:** on an empty box it moves back and clears the previous one.
- **Arrow keys and Home/End** move between boxes.
- **Paste:** pasting `123456` (or `123 456`) into any box fills all six. Anything other than 6 digits
  is ignored.
- **Phone autofill:** keep `autoComplete="one-time-code"` and `inputMode="numeric"` on the **first**
  box. iOS and Android offer the code above the keyboard and insert all six digits at once. Treat
  that like a paste.
- **Auto-submit:** when the sixth digit is in, submit once (the same `verifyMfa` call). While it runs,
  disable the boxes and show a small spinner with the text "Checking…" under them.
  - **Correct:** go on exactly as today (recovery codes at first setup, otherwise `finish()` to `next`
    or the dashboard).
  - **Wrong or expired:** show the API's message (the existing `mfaErrorMessage`) in the `FormAlert`.
    Clear all six boxes and focus the first. Give the row a brief shake (skipped under
    `prefers-reduced-motion`).
  - **429 (too many tries):** show the message with its wait time. Keep the boxes disabled until the
    wait is over, or at least don't auto-submit during it.
- **Keep a visible "Verify" button** below the boxes, enabled when all six are filled. It is for users
  who don't expect automatic submission and for assistive technology. Auto-submit and the button must
  never send twice for the same code.
- **Accessibility:** wrap the boxes in a group labelled "6-digit code". Give each box an
  `aria-label` "Digit 1 of 6" … "Digit 6 of 6". Errors must be announced (the existing `FormAlert` is
  a live region). The whole flow must work with the keyboard alone.
- **Form state:** keep react-hook-form and `mfaBodySchema` as the source of truth. The boxes write the
  joined value into `code`.

### 4.3 Sign-in (not enrolling)

- The boxes are shown, with "Use a recovery code instead" below them (section 2). In recovery mode the
  existing single text field is shown, submitted with the button (no auto-submit: recovery codes have
  a dash and letters).
- "Use a different account" stays as it is.

## 5. Acceptance criteria

- [ ] AC1 First-time setup shows a scannable QR code (white tile, also in dark theme), with the setup
      key one tap away under "Can't scan it?".
- [ ] AC2 Six digit boxes: typing, backspace, arrows, paste and phone autofill all work. The boxes fit
      at 360 px without wrapping.
- [ ] AC3 A correct sixth digit signs the user in without a click: first setup shows the recovery
      codes, and later sign-ins go straight to the dashboard or `next`.
- [ ] AC4 A wrong code shows the error, clears the boxes and focuses the first. The same code is never
      submitted twice automatically, and 429 is handled.
- [ ] AC5 Recovery-code sign-in still works via "Use a recovery code instead".
- [ ] AC6 Keyboard-only and screen-reader friendly. `/mfa` (setup and sign-in states) passes the
      accessibility scan in `03-screens`, in light and dark theme.
- [ ] AC7 Unit tests for `OtpInput` (typing, backspace, paste, auto-submit once, clear on error). The
      existing browser tests that sign in through `/mfa` still pass. Update their helper to type into
      the boxes. Paste or `fill` on the first box should work if paste is supported.
- [ ] Typecheck, lint and unit tests pass, with counts in the report. `01-frontend.md` "as built"
      notes are updated.

## 6. Out of scope

- Changing which roles need two-step verification, the code lifetime, or the attempt limits (API
  rules).
- Donor accounts: they have no two-step verification today.
- The "new version available" notice: that is FE-005.

---

## Codex report

**Date:** 2026-12-16

### Summary

Setup displays the server-issued QR on a white tile and keeps the grouped key, copy button and authenticator link under a closed disclosure. Six labelled boxes verify on completion. Sign-in also offers manual recovery-code entry. A successful first setup still shows the one-time recovery codes before continuing.

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|
| AC1 | Implemented, device check pending | Tested the loading skeleton, 184 px QR data image, white tile, closed disclosure, key, copy control and device link. Physical scanning was not verified. |
| AC2 | Implemented, browser check pending | Unit tests cover digit entry, leading zeros, ignored input, navigation, backspace, paste and a single autofill event. Browser assertions check six boxes in one row with at least 44 × 52 px targets at 360 and 1280 px. |
| AC3 | Yes, unit tested | MSW verified automatic submission, use of the replacement enrollment ticket, the recovery-code acknowledgement, dashboard and requested destination. |
| AC4 | Yes, unit tested | Checked one request for completion plus a competing submit, disabled controls during verification, clear and refocus after rejection, and a 429 wait through re-enabling. The shake uses motion-safe styling. |
| AC5 | Yes, unit tested | Switching modes clears the previous entry. A recovery code waits for manual verification. Setup hides the switch. |
| AC6 | Browser verification pending | Unit tests check labels, navigation, focus and alerts. Added light and dark axe scans for setup, returning sign-in and recovery entry. |
| AC7 | Unit tests passed, browser verification pending | Updated the common sign-in and invitation helpers to fill the first box without clicking Verify. Setup checks that the QR image decodes and opens the fallback before reading the key. |

### Files changed

- Added `front-end/src/components/ui/otp-input.tsx` and `otp-input.test.tsx`.
- Updated `front-end/src/features/auth/components/mfa-flow.tsx`, added `mfa-flow.test.tsx`, and updated `front-end/src/styles/globals.css`.
- Updated `front-end/e2e/helpers.ts`, `03-screens.spec.ts` and `staff-invite.spec.ts`.
- Updated `hope-erp/docs/01-frontend.md`, `app_context.md`, this report and the handoff index.

### Tests

- Front-end and shared typechecks and front-end lint passed.
- `npm test -w front-end` passed **352 tests in 49 files**, including 11 new cases.
- Playwright discovered **35 tests in 9 files**. The full run with `NEXT_DIST_DIR=.next/e2e` exited before testing with `Error: spawn EPERM`. Restored `next-env.d.ts`. Browser sign-ins, axe, visual checks in both themes, physical QR scanning and native phone autofill remain unverified.

### Requests to Claude

Please run the full browser suite and check QR scanning and phone autofill on a device if available. No API or seed changes needed.

### Found along the way

- The global query defaults refetch on focus and reconnect. Enrollment opts out so switching to an authenticator does not replace the scanned key. Enrollment data stays in memory with zero retention after unmount.
- The scan invites a new Finance user and signs that user in from a separate browser context. Seeded sign-in counts remain four each for super admin and finance and five for Manager Operations.
- Playwright requires the trace option at file scope. Traces are disabled for `03-screens.spec.ts` to keep setup credentials out of artifacts. MFA axe failures omit raw node HTML. The invitation flow already had tracing disabled.
- FE-005 remains separate.
