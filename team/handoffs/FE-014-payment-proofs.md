# FE-014 — Payment proof on donations

| | |
|---|---|
| **Status** | Ready |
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

*Filled in by Codex when the work is done, with the sections of `_TEMPLATE.md`.*
