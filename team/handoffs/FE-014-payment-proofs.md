# FE-014 — Payment proof on donations

| | |
|---|---|
| **Status** | Accepted (2026-12-22) |
| **Written by** | Claude Code, 2026-12-22 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | "we need to add a upload for donation reciept could be pdf or an image and then aftward saving the donation when the donation is listed we can aslo see the recipt whether pdf or an image whne clicked on the amount it popsup the reciept of that particular donation." |
| **Backend** | Done and tested (`app_context.md` entry 2026-12-22 "Donation form for donors and payment proofs: API", migration `0062`) |
| **Depends on** | nothing. Do this one before FE-015, which reuses its upload field and viewer |
| **Size** | S |

## 1. Goal

A donor sends staff a bank slip or screenshot. Staff attach it to the donation, and open it later by clicking the donation's amount.

## 2. Decisions already made

- It is called a **payment proof** everywhere, because "receipt" already means the club's own numbered receipt (`RCPT-…`).
- **Optional** in New Donation (owner). A donation can have several, at most 10.
- Donors never see it in their portal.

## 3. API contract

| Method | Path | Permission | Request | Response |
|---|---|---|---|---|
| POST | `/donation-proof-uploads` | donations:write | `ProofPresign` | 201 `ImagePresigned` |
| POST | `/donations` | as today | plus optional `proofKey` | `Donation` |
| GET | `/donations/:id/proofs` | donors:read | | `DonationProofList` |
| POST | `/donations/:id/proofs` | donations:write | `{ key }` | 201 `DonationProofList` |
| GET | `/donations/:id/proofs/:proofId/file` | donors:read | | the file: `image/webp` or `application/pdf` |
| DELETE | `/donations/:id/proofs/:proofId` | donations:write **and** records:remove | | 204 |

- **Shared:** `packages/shared/src/donation-form.ts` (types, `donationProofsPath`, `donationProofFilePath`), and `PROOF_MIME_TYPES`,
  `PROOF_MAX_BYTES`, `PROOFS_PER_DONATION` in `constants.ts`.
- **`Donation.proofCount`** says whether there is one, in the list and the detail.
- **Upload:** PUT the file to `uploadUrl` within 5 minutes with the same content type and size, as vendor images do, then send `key`.
  Send PDFs unchanged. The upload survives a refused save, so the same `key` can be sent again.
- **Show the file from the portal's own address:** `/bff` + `donationProofFilePath(…)`, in `<img>` or `<iframe>`. The CSP allows
  only `'self'` in frames, so don't frame a storage link, and don't change the CSP. Give the iframe no `sandbox` attribute: Chrome's
  PDF viewer doesn't start in one.
- **Errors:** 422 on `proofKey` (New Donation) or `key` (attach) → show the message at the upload field. 422 `too-many-proofs`.
  503 `storage-unavailable` when asking for the upload address.
- **Scope:** another person's donation answers 404, as everywhere.

## 4. What to build

1. **Proof upload field** (reusable; FE-015 uses it with another upload address). Label "Payment proof", hint "Bank slip or
   screenshot: image or PDF, up to 10 MB". Choose or drop a file; check type and size before uploading; show progress, then the
   file name with an image preview or a PDF icon; Replace, Remove, and Retry after a failure. Saving waits for a running upload.
2. **New Donation:** the field, optional, near the payment fields.
3. **Donations list:** when `proofCount > 0` the amount is a button with a small paperclip, named "View payment proof, PKR 5,000.00".
   It opens the viewer and doesn't open the row. With no proof the amount stays plain text.
4. **Viewer dialog:** title "Payment proof", with the donor and amount. An image fits the window and can be enlarged. A PDF is in
   an iframe. Always offer **Open in a new tab**, because phones often can't show a PDF inside a page. With several proofs:
   previous, next, "2 of 3". Each says "Sent by the donor" or "Added by staff", and the date.
5. **Donation detail:** a "Payment proofs" card: list, open in the viewer, **Add proof** (`donations:write`), **Remove** with a
   confirmation (`donations:write` and `records:remove`).

Also cover: loading, a file that fails to load, a read-only view (view only), 360 px, dark theme.

## 5. Acceptance criteria

- **AC1** New Donation saves with no proof, with an image, and with a PDF.
- **AC2** A wrong type or a file over 10 MB is refused before uploading; a file the API refuses shows its message at the field and
  loses nothing typed.
- **AC3** In the list, the amount opens the viewer only when there is a proof; clicking elsewhere still opens the donation.
- **AC4** Image and PDF are both shown from `/bff/…`; Open in a new tab works for both.
- **AC5** Proofs can be added and removed on the donation, according to the permissions above.
- **AC6** Works by keyboard: the dialog returns focus to the amount. In the axe scan, both themes, 1280 and 360 px.
- **AC7** One browser test: record a donation with a PDF, open it from the amount in the list, then add an image on the detail page.
  The test stack reads an upload back as a picture, or as a PDF when the announced type was `application/pdf`.
- **AC8** Typecheck, lint, all unit and all browser tests pass. `01-frontend.md` updated.

## 6. Out of scope

The public form and Donor submissions (FE-015); a proof field in Record payment; showing proofs to donors.

## 7. Pointers

- Upload with retry: `front-end/src/features/vendors/components/vendor-picture.tsx`. Test helper: `front-end/e2e/vendor-images.ts`.
- `front-end/src/features/donations/components/`: `new-donation-sheet.tsx`, `donation-table.tsx`, `donation-detail-view.tsx`,
  `donation-media-card.tsx` (photos that donors *do* see: keep the two clearly apart).
- Already changed in `front-end/` by Claude, because the API change needed it: the `submission_status` labels in
  `src/test/lookups.ts`, and two lines in `e2e/05-notifications.spec.ts` (Finance now has a bell). All 46 browser tests pass with them.

---

## Codex report

**Date** 2026-12-22

**Status** Done, in review

### Summary
Staff can attach a payment proof during New donation or later on the donation page. A paperclip turns the amount into a viewer button. The card identifies who supplied each proof and keeps staff files separate from media shared with donors. Staff can remove a proof after confirmation when both permissions allow it.

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|
| AC1 | Yes | Component tests submitted the form without a file, with an image and with a PDF. Finance saved a PDF in the browser workflow. |
| AC2 | Yes | Invalid type and oversized files made no upload request. Tests covered a stalled request, a 503 and Retry, both field error paths, preserved payment details, replacement and duplicate confirmation. |
| AC3 | Yes | Only the amount with a proof became a button. Enter opened the viewer without navigation. Clicking the status opened the donation. Record and donor links retain their own destinations. |
| AC4 | Yes | Chrome rendered the test PDF and image through `/bff`, opened both in new tabs and navigated between files. A component test retried a failed image. |
| AC5 | Yes | Finance added a picture on the donation page. Component tests verified the cap, read-only and write permissions, confirmation and the DELETE request. |
| AC6 | Yes | Escape returned focus to the amount. The Chrome axe scan covered New donation's Payment step, Add proof, both viewer modes, the card and Remove at both widths and themes. |
| AC7 | Yes | Extended the existing Finance journey in `02-workflow.spec.ts` to use its donor, payment and verified session. |
| AC8 | Yes | Both typechecks, lint, 472 unit tests and 47 browser tests passed. Updated the as-built and testing sections of `01-frontend.md`. |

### Files changed
- New in `front-end/src/features/payment-proofs/` — `proof-upload.tsx`, `proof-trigger.tsx`, `proof-viewer.tsx`, `use-donation-proofs.ts`, `payment-proofs-card.tsx`, `add-proof-dialog.tsx` and `payment-proofs.test.tsx`.
- In `front-end/src/features/donations/` — `api.ts`, `components/new-donation-sheet.tsx`, `components/donation-table.tsx`, `components/donations-view.tsx` and `components/donation-detail-view.tsx`.
- `front-end/src/components/data-table.tsx`, `front-end/src/features/lazy-forms.ts`, `front-end/src/features/project-manager.test.tsx`, `front-end/e2e/02-workflow.spec.ts` and `front-end/e2e/03-screens.spec.ts`.
- `hope-erp/docs/01-frontend.md`, `app_context.md` and `team/handoffs/FE-014-payment-proofs.md`.

### Tests
- `npm run typecheck -w front-end`, `npm run typecheck -w packages/shared` and `npm run lint -w front-end` passed.
- Final run of `npm test -w front-end -- --maxWorkers=6` passed 472/472 tests in 59 files (64.42 seconds), including 13 new tests. Timeouts and assertions were unchanged. See below for intermittent failures in earlier runs.
- `npx playwright test --max-failures=1` from `front-end/` with `NEXT_DIST_DIR=.next/e2e` passed all 47 tests in 7.9 minutes after the two detail fixes below.
- Three focused tests passed in installed Chrome on the disposable stack. The regular headless shell lacks Chrome’s inline PDF viewer, so the extra run checked actual rendering and the PDF tab.
- Extra check `npm run test:perf` from `front-end/` with `NEXT_DIST_DIR=.next/proof-perf` built successfully. Its single test failed on initial JavaScript. All 13 routes were over 170 kB in FE-011 and remain over budget. Donations measured 345.1 kB compared with 344.2 kB in FE-011. All routes passed the local paint and layout-shift checks.

| Route | Gzipped JS (kB) | LCP (ms) | CLS |
|---|---:|---:|---:|
| /dashboard | 310.5 | 372 | 0.001 |
| /donors | 343.2 | 240 | 0 |
| /donations | 345.1 | 196 | 0 |
| /payments | 342.9 | 112 | 0 |
| /projects | 351.2 | 140 | 0 |
| /vendors | 338.5 | 392 | 0 |
| /allocations | 318.6 | 72 | 0 |
| /receipts | 343.8 | 372 | 0 |
| /reports | 316.7 | 64 | 0 |
| /admin/users | 344.1 | 68 | 0 |
| /admin/lookups | 319.1 | 60 | 0.019 |
| /admin/audit | 338.7 | 372 | 0 |
| /admin/import | 317.0 | 144 | 0 |

### Checked in a browser
Inspected screenshots in light and dark at 1280×800 and 360×800. The test API supplies a blank one-page PDF and a solid-colour picture. The browser intercepts storage PUTs. I did not use real donor files, live storage, a physical phone or a screen reader.

### Deviations from the handoff
The main grid is in `donations-view.tsx`. The compact table in `donation-table.tsx` also gets the amount button on the staff dashboard and staff donor page. The full grid previously opened the donation only through links. Its row now also opens the record on a click outside links and buttons. Other grids are unchanged.

### Requests to Claude
None.

### Questions for the owner
None.

### Found along the way
The first full browser run stopped after 39 passing tests. Axe flagged the existing “To projects” paragraph in the donation summary's definition list. I changed the hint to a description. At 360 px the Payments table also pushed the page beyond the viewport. I confined scrolling to the table and added a page-width check.

The first full unit run passed 472/472. Repeat runs varied. One timed out in donation project selection while Playwright ran (471/472). An independent run timed out in project creation, project selection and lookup previews and could not find “Actions for Sana” in time (468/472). With four workers the invitation test alone timed out (471/472). A default run had a project selection timeout and a disabled pointer on “Change role” (470/472). All 13 new tests passed in each run.
