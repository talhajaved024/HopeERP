# 01 — Frontend specification (Next.js 16 + React 19)

## 1. Goals & budgets
- Staff portal; desktop-first, fully responsive down to 360 px.
- Budgets (CI-enforced): LCP < 2.0 s (p75, 4G), INP < 200 ms, CLS < 0.05, initial JS ≤ 170 KB gzip per route, Lighthouse ≥ 95, WCAG 2.2 AA, zero serious axe violations.

## 2. Architecture
- **Backend-for-Frontend:** the browser only calls the portal's own origin. Server Components call the API at `API_INTERNAL_URL`; client islands call `/bff/*` route handlers, which forward cookies + CSRF header to the API. The public `/bff/version` route reads only the local release ID and sets `Cache-Control: no-store`.
- Server Components by default; `"use client"` only on interactive leaves (forms, tables with row actions, charts, dialogs).
- The API is the authority for permissions. Portal role checks only hide UI.

```
apps/portal/src/
├─ app/
│  ├─ (auth)/login/page.tsx, (auth)/mfa/page.tsx, (auth)/reset-password/page.tsx, (auth)/accept-invite/page.tsx
│  ├─ (portal)/layout.tsx                      # sidebar, topbar, ⌘K, theme toggle
│  ├─ (portal)/dashboard/page.tsx
│  ├─ (portal)/donors/page.tsx, donors/[id]/page.tsx
│  ├─ (portal)/donations/page.tsx
│  ├─ (portal)/payments/page.tsx
│  ├─ (portal)/projects/page.tsx, projects/[id]/page.tsx, projects/@panel/(.)[id]/page.tsx
│  ├─ (portal)/allocations/page.tsx
│  ├─ (portal)/receipts/page.tsx
│  ├─ (portal)/reports/page.tsx
│  ├─ (portal)/admin/users/page.tsx, admin/audit/page.tsx, admin/import/page.tsx
│  ├─ bff/version/route.ts
│  └─ bff/[...path]/route.ts
├─ features/<feature>/{api.ts, components/, hooks/}
├─ components/ui/          # shadcn/ui, themed
├─ lib/{api-client.ts (server-only), bff-client.ts, auth.ts, csrf.ts, format.ts, rbac.ts, query-client.ts}
├─ styles/globals.css
└─ proxy.ts                # Next.js 16 request proxy (formerly middleware.ts)
```

As built, `front-end/src/app` also has `(auth)/donor/*` (register, verify, setup, forgot and reset password), `(donor)/my` with `donations/new`, `give/[token]`, `(portal)/vendors`, `media-review`, `donations/[id]`, `donations/submissions`, `donors/link-requests`, `admin/{lookups,announcements,anomalies,roles}` and `view-as`. The `@panel` slide-over was not built.

Zod schemas and API types are imported from `@hope/shared` — never redeclared in the portal.

## 3. Design system — "Aurora Trust"

> **As built (4 Dec 2026): HOPE Club brand.** The teal-and-navy tokens below are the original spec. The portal now uses the colours of hopeclub.pk, in `front-end/src/styles/globals.css`:
> - **Palette:** `--color-brand-*` (royal blue `#046BD2` / `#045CB4`, navy `#013F8A`, deep navy `#0A2A5C`) and `--color-sky-*` (`#2FA8DF`). Primary `#046BD2`, solid buttons `#045CB4` (hover `#013F8A`), headings `--heading` `#0A2A5C`, background `#F3F7FB`, navy sidebar. Dark theme: sky-blue primary on deep navy.
> - **Fonts:** headings (`font-display`: page, card, dialog and sheet titles, dashboard figures) use Poppins, the site's typeface (`@fontsource/poppins`, weights 500–700). Body, tables and forms stay in Inter.
> - **Compact sizing:** fields and buttons are 36 px (`h-9`; small 28 px); table cells `px-3 py-2`; card padding 16 px; page titles `text-xl`; top bar 56 px; sidebar 240 px; content up to 1600 px wide.
> - **Interactive touches:** `.lift` on clickable tiles, the brand gradient (`.brand-gradient`), the sidebar glow (`.sidebar-surface`), and a blue hover on table rows and buttons.

**As built (16 Dec 2026, FE-001b).** Table headers use `text-fg/75` on their tinted background. Warning badges such as Partial blend equal parts of the warning and text tokens in OKLab for contrast. The status icon and label stay visible in both themes.

### Tokens (paste into `src/styles/globals.css`)
```css
@import "tailwindcss";

@theme {
  --font-sans: "Inter", ui-sans-serif, system-ui;
  --font-display: "Inter Display", var(--font-sans);
  --font-mono: "JetBrains Mono", ui-monospace;

  --color-navy-900: #0B1B2E;  --color-navy-700: #0F2A44;
  --color-teal-50: #F0FDFA; --color-teal-100: #CCFBF1; --color-teal-200: #99F6E4; --color-teal-300: #5EEAD4;
  --color-teal-400: #2DD4BF; --color-teal-500: #14B8A6; --color-teal-600: #0D9488; --color-teal-700: #0F766E;
  --color-teal-800: #115E59; --color-teal-900: #134E4A;
  --color-violet-600: #7C3AED; --color-amber-500: #F59E0B; --color-coral-500: #F43F5E; --color-emerald-500: #10B981;

  --radius-input: 8px; --radius-card: 12px; --radius-dialog: 16px;
  --shadow-soft: 0 1px 2px rgb(15 42 68 / .06), 0 8px 24px -8px rgb(15 42 68 / .18);
  --ease-spring: cubic-bezier(.22, 1.2, .36, 1);
}

:root {
  --bg: #F8FAFC; --surface: #FFFFFF; --muted: #F1F5F9; --border: #E2E8F0;
  --text: #0F172A; --text-muted: #64748B;
  --primary: var(--color-teal-500); --primary-fg: #FFFFFF;
  --success: var(--color-emerald-500); --warning: var(--color-amber-500);
  --danger: var(--color-coral-500); --info: var(--color-violet-600);
  --sidebar: var(--color-navy-900);
  --ring: color-mix(in oklab, var(--primary) 45%, transparent);
}
.dark {
  --bg: #0B1220; --surface: #111A2E; --muted: #16213A; --border: #1E2A44;
  --text: #E2E8F0; --text-muted: #94A3B8; --primary: var(--color-teal-400);
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: 1ms !important; transition-duration: 1ms !important; }
}
```

Rules:
- Components reference **semantic** variables (`--primary`, `--surface`…), never raw hex.
- All money uses `tabular-nums`; IDs/codes (`DN-…`, `HP-…`, `RCPT-…`) use the mono font.
- Status badges always combine colour + icon + label:

| Status | Token | Label |
|---|---|---|
| paid / completed | `--success` | Paid / Completed |
| pending / partially_paid | `--warning` | Pending / Partial |
| funded / in_progress / allocated | `--info` | Funded / In progress |
| voided / failed / cancelled | `--danger` | Voided / Failed |
| planned | neutral | Planned |

- Fonts via `next/font/local` (self-hosted, subset). Icons: `lucide-react`.
- Light + dark themes (`next-themes`, class strategy); default = system.

## 4. Screens

The Roles column is from the original plan. Screens and buttons follow the permissions in `02-backend.md` §6: project managers, for example, have worked with donors, donations, payments and receipts since 21 Dec 2026.

| Route | Roles (UI) | Must have |
|---|---|---|
| `/login`, `/mfa` | public | Email and password, QR setup, six-digit authenticator verification or a recovery code. `?next=` accepts only safe relative paths. |
| `/dashboard` | all | 4 KPI cards (collected this month, outstanding, active projects, families served) with count-up; collections vs pledges chart (6 months); project pipeline donut; recent donations table; quick actions |
| `/donors` | admin, finance (+read for others) | server-side search (debounced 250 ms), filters country/city, virtualized table, create/edit sheet, soft delete with confirm |
| `/donors/[id]` | read | profile + timeline (donations → payments → receipts → allocations) |
| `/donations` | admin, finance | list with status filters; **New donation** multi-step sheet: donor (combobox + inline create) → amount/currency/date/purpose → optional payment → review. Generates one `Idempotency-Key` per open form |
| `/payments` | finance | record payment against donation with live "remaining" meter; reverse with reason; duplicate-ref warning |
| `/projects` | admin, PM | table / kanban (drag between statuses → PATCH) / map (MapLibre, lazy) views |
| `/projects/[id]` (and slide-over panel) | read, PM edits | details, progress slider, beneficiaries editor, Photos and videos (upload for review, reorder within each kind, compare Before and After photos), funding bar |
| `/allocations` | admin, finance | donations with unallocated balance (left) → drag onto projects (right); split dialog with amount slider; optimistic update + rollback |
| `/receipts` | finance | issue, live preview (HTML from `/receipts/:id/preview`), download, email, Send on WhatsApp, void (reason required), job progress toast |
| `/reports` | admin, PM | completion-report builder for completed projects with preview + generate; exports of any filtered list |
| `/admin/users` | `users:manage` | invite by email, resend invitations, edit roles, appoint or remove Assistant Managers, activate/deactivate, email password resets, reset MFA, sessions |
| `/admin/audit` | admin | filterable virtualized audit log, JSON diff viewer |
| `/admin/import` | `settings:manage` | upload CSV → dry-run report → commit |

Added since this table was written (the portal lives in `front-end/`; this spec calls it `apps/portal`):

| Route | Who (UI) | What |
|---|---|---|
| `/donations/[id]` | read | donation detail |
| `/media-review` | `media:review` | Review photos, videos and families by project and status |
| `/vendors` | `vendors:manage` | Vendor directory, search, status filter, missing details and Add vendor |
| `/vendors/[id]` | `vendors:manage` | Contact and bank details, CNIC viewer, Portal access, assigned projects, Edit and Switch off or on |
| `/donors/link-requests` | `donors:write` | Portal requests: donors whose phone number matched an existing record, to confirm or reject |
| `/admin/lookups` | `settings:manage` | Projects with their types and serials, Paid Via, Source |
| `/admin/roles` | `roles:manage` (super admin only) | whether each role sees all records or its own |
| `/admin/anomalies` | `security:manage` (super admin only) | security anomalies, their events, blocked addresses with manual block and unblock |
| `/admin/announcements` | `announcements:manage` (super admin, admin) | messages to donors: write, correct, set a last day, withdraw; state, writer and "read by" per announcement (`features/announcements`) |
| `/view-as/<id>/…` | `users:manage` | another user's full portal under an impersonation banner, opened in a new tab from Users → Impersonate; `/view-as/ended` when it ends |
| `/accept-invite` | public | checks the one-hour, single-use invitation, accepts the new password, then opens `/mfa` for enrollment or `/dashboard` when MFA is unnecessary |
| `/reset-password` | public | checks the link on opening; countdown, then "This link has expired" |
| `/login?reason=two-step` | public | notice shown when a session was ended because two-step verification is now required |

**Donor portal** (separate from the staff portal; its own session, no sidebar or search; its bell holds the club's announcements, `features/donor-portal/components/donor-announcements.tsx`, not the staff notifications):

| Route | Who | What |
|---|---|---|
| `/login?as=donor` | public | the donor side of the sign-in page: the Staff / Donor tabs turn the form over (3D flip) and the two halves of the page trade places on one spring (`features/donor-auth`, Motion); instant with reduced motion; the choice lives in the address |
| `/donor/register`, `/donor/verify`, `/donor/forgot-password`, `/donor/reset-password` | public | create an account, confirm the address (asks for the password), reset a password |
| `/donor/setup` | public | Donor ID and one-time setup code from staff, then a new password |
| `/my` | donor | their donations as cards: amount, received, status, funded projects with progress, a cover photo; unread announcements from the club in full at the top ("Got it" marks one read). The accessible names of "Got it" and the bell panel’s "Mark as read" start with the visible button text and identify the announcement by title |
| `/my/donations/new` | linked donor | record a donation with payment details and proof, review it and send it for staff confirmation |
| `/my/donations/[id]` | donor | summary, receipts to download, projects and progress, photo and video viewer |

Donor pages are rendered on the server (`lib/donor-auth.ts`); the browser posts account forms, phone updates, donations with their proof, and announcement read marks (`lib/donor-client.ts`, with the donor's own CSRF cookie). Status wording comes from the database with each record, because donors cannot read `/v1/lookups`. The CSP has `media-src` for videos from storage. Staff share media on the donation page (`features/donations/components/donation-media-card.tsx`).

### WhatsApp to project donors as built (24 Dec 2026, FE-020)

- **WhatsApp to donors** follows the gallery on a project. It requires `projects:message` and is hidden in read-only views. The API supplies the permitted donors, masked phone numbers and the count of other donors a manager can reach.
- **Send photos and videos** opens a full-height sheet. Choose up to ten approved files by stage, in delivery order. Videos that do not fit WhatsApp are disabled. The shared size calculation checks the combined files. **Send completion report** appears when a report exists and waits for its PDF. Each donor gets a copy without other donors’ names.
- Donors who still need something in the selection start checked. The list explains missing or shared numbers and shows what donors have already received or are due to receive. Search narrows Select all to matching eligible donors. The shared **Send from** control lists club numbers. Staff can edit the suggested text and preview the first donor’s message and first file’s stage and caption. Confirmation names the number and warns if some messages will have to wait.
- One open sheet has one idempotency key. Confirmation sends once. A lost response can be checked by submitting the same request with the same key. Validation errors refresh the choices. The history and open recipient list refresh every ten seconds while active. Staff can confirm **Stop the rest** when allowed. Only failures offer a new send with a fresh key and another confirmation. For partial or unconfirmed results, ask the donor what arrived first.

### Review and project media as built (23 Dec 2026, FE-019)

- **Review** follows Projects (`g w`). The page and navigation require `media:review`. A read-only view can inspect submissions and cannot make decisions. The bell opens the relevant project on Photos and videos or Families. The address keeps the project, tab, status and cursor. Waiting for review is the default.
- **Photos and videos** shows 20 files per page, grouped by project. Use arrows and Enter to open a file, then left or right to browse. The reviewer can change the stage and caption before approval. A approves and R asks for a rejection reason. Selection numbers show the order that will reach the project. Select whole project checks for waiting files beyond the current page. Above 50 files, choose smaller batches. Each batch is one decision with one reason if rejected. A conflict clears the selection, shows the API message and refreshes the list with the same filters.
- **Families** shows the household, contact, notes, project and vendor. Approval adds the submission to the project’s beneficiaries and count. Rejection requires a reason. Both decisions are final.
- **On a project**, staff with `projects:write` use the same file picker, queue and preview as vendors. Each chosen photo has a local thumbnail beside its name. Sending, cancelling or leaving releases the object URL. Staff see their own processing, waiting, failed and rejected items, with reasons and removal of undecided files. Processing files refresh every five seconds. Reviewers get a linked waiting count. Their own uploads appear in the gallery as soon as processing finishes.
- **Approved media** appears by stage, photos first. Videos have a still picture, play button and length. Staff can edit captions and order videos within a stage with `projects:write`. Removal also needs `records:remove`. Donors can play approved project videos from the donation. A completion report needs an approved After photo. The waiting hint uses only submissions visible to the current user.

### Vendor portal as built (23 Dec 2026, FE-018)

| Route | Who | What |
|---|---|---|
| `/vendor/login` | public | Vendor ID and password. A live vendor session goes straight to My projects. The Staff / Donor sign-in page links here. |
| `/vendor/setup` | public | First password or replacement. Submit the ID and code, then choose and confirm a password. Each wrong code costs one of five tries. |
| `/vendor` | vendor | Assigned project cards with type, area, status and counts of the vendor’s own uploads. |
| `/vendor/projects/[id]` | assigned vendor | Send photos and videos, see decisions and reasons, add families and withdraw undecided items. A cancelled project has no sending controls. |

- **Sessions.** Each private page checks the vendor account on the server. The proxy and BFF share vendor refresh requests. The vendor client uses its own CSRF cookie and retries an expired protected request once after refresh. Setup and sign-in submissions are never replayed. Staff views do not scope vendor API calls.
- **In the field.** Choose Before, During or After, take a photo or pick several files, then add optional captions and send. The shared picker in `features/project-uploads/` prepares photos locally to remove location data. MP4, MOV and WebM videos go directly to signed storage unchanged, up to 300 MB. Two files can upload at once. Each has progress, Cancel and a separate retry. Leaving during a transfer triggers the browser’s warning.
- **Review.** The page checks every five seconds while files are being prepared. It shows thumbnails, a video player and reasons for refusals or processing failures. The API supplies project labels. Stage and review labels live in the vendor feature because vendors cannot read staff lookups. Each new family form gets one idempotency key, kept through retries.
- **Portal access.** With `vendors:manage`, a vendor record shows the account status, last sign-in, code issuer, expiry and remaining attempts. A manager can issue a seven-day code, copy it or the full setup instructions while the dialog is open, and confirm removal. Switching off a vendor also ends access. Read-only views hide these actions.

### Staff access and WhatsApp numbers as built (23 Dec 2026, FE-017)

- **Users.** An Assistant Manager badge sits beside the underlying role. The row menu uses `canBeAssistant` and `assistantSince` to offer appointment or removal. Each confirmation explains the change and immediate sign-out. Deactivating an assistant ends the appointment, with a warning in Edit and in the row menu. Appointments are excluded from invitation, role selection and filtering.
- **Settings.** Lookups, project serials and Import use `settings:manage`. Assistant Managers can reach these screens, Vendors, Audit log and Announcements. Users and opening another staff member’s portal require `users:manage`. Opening another portal also requires all records.
- **Roles.** The super admin can confirm All records, Shared within the role or Own records for each other role. Small screens show the selector under the role description. Manager Operations and Assistant Manager start with all records. Project managers share records with colleagues in the same role. The dashboard, money screens, Donors and Donor submissions explain the session’s scope. Donor names and codes remain shared. Contact visibility and edit access follow `Donor.mine` and permissions.
- **Receipt delivery.** The reusable `components/whatsapp-number-field.tsx` shows the preview’s numbers and remaining daily allowances above Message. It starts on the connected default or the first connected number. Disconnected choices are disabled. At zero, staff can still message recent recipients. If the list is unavailable, staff can retry loading it without losing the caption. A refused sender shows an error at Send from and refreshes the list. The receipt grid keeps the sent time only.
- **Retries.** A timeout or send in progress keeps the number locked and reuses the send ID. After an unconfirmed delivery, **Send again anyway** prepares a new ID and unlocks the number before staff send again. Switching numbers after a definite failure starts a new send. The original number’s daily limit or disconnection wait still applies if staff switch back.

### Recording a donation in the donor portal as built (22 Dec 2026, FE-016)

- Linked donors open **Record a donation** on `/my`. Other accounts return to the existing phone or link confirmation step if they open the address directly.
- The server reads the form options with the donor session. The form starts at Donation and reuses Payment and Review from `features/donation-form/gift-steps.tsx`. It needs no public link, phone or contact details. Proof upload authorisation and submission go through `/bff/donor-portal/` with the donor’s CSRF cookie. Both can renew an expired donor session once.
- The open form keeps one idempotency key for retries. A duplicate reference takes the donor back to Reference No. A scanner outage shows the message at Payment proof and keeps the uploaded file. A refused file must be replaced. Other entered fields stay in the form.
- After sending, **Back to my donations** loads the latest submissions. **Your submissions** appears above confirmed donations only when there are waiting or rejected payments. These cards show amount, project, reference, payment date and status. They have no links, proofs or staff notes. Only confirmed donations contribute to totals. On window focus the portal refreshes both lists so a staff decision moves an accepted entry into donations or shows **Not accepted** with contact guidance.
- Public, donor and staff forms use the same day-first DatePicker and lazy calendar described in §8.

### Donation form and staff review as built (22 Dec 2026, FE-015)

- **Public form** at `/give/[token]`. A signed-out visitor or a staff member can open it. The page uses the HOPE Club logo, one step at a time, with no staff navigation. It is excluded from indexing and sends no referrer. The browser posts the token in the body to `/bff/donation-form/*`, omitting cookies, CSRF and session refresh. The form uses the lists from `open`. The draft and its submission key live only in the open form.
- **Phone and details.** A plausible number is checked after 600 ms without a change. Editing cancels the old check and clears the greeting. A registered donor sees only the greeting supplied by the API, or “Welcome back!” if no name is returned. Continue skips their details. Other donors enter a full name and can add gender, email, city and country.
- **Donation, Payment and Review** share their fields and validation in `features/donation-form/gift-steps.tsx`. The parent supplies the form, option lists and upload handler. A project is optional. Its type is required if the selected project has types. Full payment locks the amount paid to the donation amount. An installment must be smaller. The form requires an image or PDF up to 10 MB and **Reference No.**, sent as `payment.transactionRef`. The payment date also becomes the donation date on acceptance.
- **Sending.** A refused reference takes the donor back to Payment with the message beside the number. A failed send keeps the draft, uploaded proof and idempotency key. A rate limit pauses requests for the retry period. A closed link replaces the form. The thank-you page explains the staff check and links to `/login?as=donor`. Sending another donation starts a fresh form.
- **Donor submissions** follows Donations in the sidebar (`g s`). The list at `/donations/submissions` and the detail at `/donations/submissions/[id]` require both `donors:write` and `donations:write`. Staff can create, copy, share on WhatsApp, replace or switch off their link. Waiting, Accepted, Rejected and All use 20-row cursor pages. The amount opens the proof. The donor name and the donation notification open the submission. Portal submissions identify the donor by account and have no typed contact details. Unassigned entries will belong to the member who accepts them.
- **Staff decision.** Staff can review the details and proof together. Accept also requires `payments:write`. Multiple phone matches require a donor choice. For an email-only match staff can use the existing donor or add a different donor without that email. The duplicate warning preserves this choice. Acceptance links to the recorded donation. Rejection allows an optional staff-only note and explains deletion of the form and proof after 90 days. Read-only views omit sharing and decision controls.

### Payment proofs as built (22 Dec 2026, FE-014)

- Staff can attach a bank slip or screenshot on the Payment step of New donation. This is optional, including on a pledge. The field accepts a JPEG, PNG, WebP or PDF up to 10 MB by picker or drag and drop. Images are re-encoded locally. PDFs upload unchanged. Continue waits until the file is uploaded or removed. Back, Review and duplicate confirmation retain the upload. A refused file returns staff to the field with their draft intact.
- In staff donation lists a paperclip beside the amount opens **Payment proof**. An amount without proofs stays plain text. The Donations grid also opens the record from the rest of the row, preserving links and actions. The viewer shows the donor, amount, source and date, with Previous and Next for multiple proofs. Staff can enlarge images or open either file type in a new tab. Files load on demand through the portal's own BFF, including the current impersonation prefix.
- The **Payment proofs** card on donation detail is separate from media shared with donors. Staff who can read the donation can view proofs. Adding one requires `donations:write`, up to ten per donation. Removing one also requires `records:remove` and confirmation. Read-only views hide both actions. The donor portal has no proof viewer.
- **PDF fallback (FE-015).** If the device reports no inline PDF support, both viewers show a permanent hint and the new-tab link. No iframe or file-loading timer is started.
- **PDF checks (FE-015).** The public form, New donation and Add proof show scanner errors beside Payment proof. A 503 `virus-scan-unavailable` keeps the upload available for another save. A 422 at the file field clears the key and requires another file. Staff can also remove the optional file from New donation. Neither error discards the other fields.

### Editing and removal as built (21 Dec 2026, FE-007)

- A donor, beneficiary, project photo or donation photo/video can be removed only with both the relevant write permission and `records:remove`. The donor must also be editable (`mine`). Editing and uploads remain available with write access. Read-only impersonation hides all these actions.
- **Edit donation** opens from the Donations row menu or the donation page with `donations:write`. The sheet shows the donor, currency and current allocations as text. Staff can correct Project and Project Type without moving money. An unchanged choice stays visible even when switched off and is omitted from the update. The amount hint uses the larger of the paid and allocated totals. An issued receipt stays unchanged. Only changed fields are submitted, and clearing an optional value sends `null`.
- **Correct payment details** opens from Payments or the donation page with `payments:write`. Staff can correct the date, Paid Via and Transaction ID. The amount is fixed. Reversed payments have no action. An active receipt disables correction on the donation page. The Payments dialog shows conflicts from the API. Staff without `receipts:void` are directed to someone who can void receipts.
- **Change amount** in a project's Funding sources card requires `allocations:write` and saves the new total. Without `allocations:reduce`, the dialog refuses reductions locally and closed projects hide the action.
- Project managers can now issue, preview, download, email and send receipts on WhatsApp for donations in their scope. They cannot void receipts or reverse payments. The UI checks the individual permissions in the session.
- **Issue receipt** waits for a donor selection before loading donations. Switching donors clears the selected donation immediately. The picker only offers paid or partially paid donations matching the current donor ID, including while the new list loads.

### Donor identity as built (16 Dec 2026, FE-001)

- Donors sign in with an email or Donor ID. At `/donor/setup` they check their Donor ID and one-time code, then enter a new password twice. Success opens `/my`. Donors without email can ask staff for another code.
- Both donor pages check `DonorSession.state` on the server before loading donation data. A donor who needs a phone gets a required dialog with sign-out. The phone field displays the API's explanation, including when several older records share one number. While staff check a match, the donor can read announcements or cancel and enter another number. Rejection notes appear above the phone field. Returning focus to the waiting page checks for a decision.
- Active donors see each donation's current step. Donation detail displays the five steps and dates, chronological history and available donor copies of project completion reports. Labels, events and eligible reports come from the API.
- Staff with `donors:write` outside read-only views can open **Portal requests** from Donors. The count covers the first page, with a plus when more exist. `/donors/link-requests` defaults to waiting requests, with a status filter and 20-row cursor pages. Each row opens the donor record.
- **Portal access** on donor detail uses `portal_access` and `donor_link_status` lookups. Only staff with `canManage` outside read-only views see code and request actions. A newly issued code appears once in a dialog with a copyable message. Closing discards it. Duplicate phone errors on donor creation or editing appear beside Phone.

Also as built:

- **Notification bell** in the top bar (`components/shell/notification-bell.tsx`): live through Server-Sent Events, role-based, always the signed-in person's own.
- **"Busy" screen** (`components/shell/service-busy.tsx`): shown by the portal layout when the API answers 429 or 502–504; it retries by itself.
- **Lookups from the database:** roles, payment methods and every status label come from `GET /v1/lookups` (`useLookups()`); ESLint forbids constant lists in the portal. The status table in §3 gives the seeded tones.
- **Receipt delivery on WhatsApp (FE-003).** Staff with `receipts:issue` outside a read-only view can open the send window from a receipt menu or the PDF-ready toast. The window at `/receipts?whatsapp=<receiptId>` shows the API-supplied number (masked where required), PDF name, service availability and previous send time. Staff can edit or clear the suggested message (1,024 characters). Pending PDFs are checked every three seconds. The send respects Retry-After and reuses the send ID for safe retries. An unconfirmed delivery requires an explicit “Send again anyway”. Successful sends update the WhatsApp timestamp separately from email status.
- **Release updates (FE-005).** A release build embeds `APP_VERSION` and uses it as the Next.js deployment ID. Visible tabs check `/bff/version` on startup, on returning to the tab, on reconnect and every five minutes with up to 30 seconds of jitter either way. A different release or failed lazy import shows a polite, sticky info bar under the staff or donor header, or above signed-out content. Later hides it for that release in the tab. Reload refreshes the page only on request. Failed checks stay quiet. Unset and `dev` builds skip the feature.
- **Staff two-step verification (FE-004).** First setup displays the server-issued QR on a white tile in both themes. A disclosure offers the grouped key, copy action and authenticator link. The six boxes accept keyboard input, paste and phone autofill. The sixth digit triggers a single verification. A failed attempt clears the boxes and returns focus to the first digit. Rate-limited attempts wait for Retry-After. First setup shows recovery codes once before continuing. At sign-in, staff can switch to manual recovery-code entry or continue directly to their destination after a valid authenticator code.
- **Staff invitations (FE-002).** Invite user and row menus stay disabled until the page is interactive (FE-002b). Invite user offers the roles returned by lookups. The recipient chooses their password. Invited and Invitation expired badges show local expiry on hover. Resend invitation replaces the link for active invitees. Until acceptance, session controls, impersonation and resets stay hidden. Read-only views hide these actions.
- **Password reset emails (FE-006).** With `users:manage`, the Users row menu and the Password section in Edit offer “Send password reset email” for active accounts with accepted invitations. The link goes to the address on file and lasts five minutes. Sending your own link keeps you signed in until you choose a new password, which ends sessions on every device. Sending a colleague a link signs them out everywhere immediately. The confirmation and success message distinguish these cases. Sending leaves Edit open with unsaved changes intact.
- **Returning donors (FE-002).** On `/` and ordinary `/login`, a donor-only session resumes at `/my`, renewing access when needed. Staff sessions take precedence. The explicit donor sign-in page stays at `/login?as=donor`.
- **Profile pictures** in the top bar, account menu and Users.
- **Admin → Roles** (`/admin/roles`, `features/roles`, shortcut `g e`) uses `roles:manage`. The scope hints in `components/own-records-hint.tsx` use `MeResponse.dataScope` and the signed-in role’s label.
- **Vendors (FE-009).** The Vendors link follows Review (or Projects when Review is hidden) in the sidebar (`g v`). New vendor opens `/vendors?new=true`. Search by name or ID stays out of the address bar. Status and 20-row cursor paging use the usual filters. Managers can add a vendor with a name and phone, then complete the picture, CNIC images and bank details later. The directory and record show what is missing. Read-only views hide all write actions.
- **Private vendor information.** The browser requests the audited record only on the open page. Vendor links disable prefetch. Active screens renew signed image links before their five-minute expiry. The sheet prepares JPEG, PNG or WebP files on Save and reuses completed uploads after a validation failure. Replacing or removing a picture discards its pending key.
- **Vendor on a project.** The optional searchable picker uses `/vendors/options` and shows the name and ID together. Choosing “No vendor” clears the assignment. Existing projects retain switched-off vendors. If options fail to load, saving omits `vendorId`. Staff see the name and ID or None on the project page. Only `vendors:manage` gets a link. The donor portal has no vendor information.
- **Admin → Lookups (FE-008).** The tabs are Projects, Paid Via and Source. Old `?tab=project_types` links open Projects. Expand a project name to add, rename, reorder or switch its types on and off. Edit type moves a type to another name. Choose project links a type in “Not linked yet”. Switching off a project hides its types from new projects while preserving their individual settings. Read-only users can expand groups. On small screens the row menu holds the actions.
- **Project serials (FE-010).** Admin → Lookups → Projects loads the last number and next serial for FH, FM and FS each time it opens. Set number loads on first use and accepts whole numbers including zero. The API decides whether a number is already in use. Add type follows the shared name suggestion until the user chooses a series or None. Editing the series affects new projects only. Read-only views hide Set number.
- **Project identity.** The server supplies the full project code. Different projects may display the same code and a new donor’s allocation can change it. Links and selection use project IDs. Saving an allocation or creating a donation with an allocation refreshes project data, donation and donor records, search and linked vendor records.
- **Project form (FE-008).** Title determines Type through `projectTypesFor` and the active entries from `useLookups()`. A single type is selected automatically. Multiple types require a choice. With no types, the form disables Type and saves the project without one. Older titles outside the list allow all active type names. An unchanged title keeps the saved value, including a moved or inactive type. Project views and donor progress omit missing type information.
- **Edit conflicts (FE-013).** Edit donor, Edit donation, Correct payment, Edit project and Edit vendor use the revision that supplied the form values. A background refresh leaves that revision alone. The server can refuse a stale save. “Load the latest details” refreshes untouched fields and keeps the draft, with “Now:” under differing fields. Staff can review and save again. A project name and its type stay together. Saving still works if the API omits the revision. Project card moves and vendor status switches omit the check.
- **Project Type focus.** Continue in New donation and Save changes in Edit donation focus the type selector if a required type is missing.
- **Duplicate records (FE-012).** New project and Add vendor send one idempotency key for the lifetime of the form. If an earlier attempt saved different details, the API message stays in the form and the list refreshes. A vendor phone conflict appears on Phone.
- **Donation and payment confirmation.** New donation and Record payment request a duplicate check on every normal submit. Only the API can trigger “This may already be recorded”. Go back has initial focus and preserves the draft. Save anyway sends that draft with the same key and omits the warning flag.
- **Donation project choice (FE-011).** Project starts at “No project yet”. Project Type follows the active types of the selected name. One type is automatic, several require a choice and a project with no types saves without one. Changing either field clears the serial. Review shows the name, type and serial or “Decide later”.
- **Which project.** With `allocations:write`, the optional picker searches and pages open projects by title, type and serial. It shows the serial, area and funding gap for projects in the donation currency. “Decide later” saves the name and type without allocating. Selecting a serial allocates the entire donation by project ID.
- **Given for.** The donation page and Allocate dialog show the saved name and type. Allocate offers matching open projects first and keeps other eligible projects available.
- **New donation follows the tracking sheet** (`features/donations/components/new-donation-sheet.tsx`): the same four steps, with the sheet's fields and a Payment mode choice (Full payment / Installment / No payment yet). The donations grid shows Record No, Project, Paid via and the receipt number, and filters by Record No and Source; the donation page lists every sheet field.
- **Checks and balances.** New donation: a warning lists the chosen donor's unpaid donations, with "Record payment" handing over to the payment form (`features/donations/components/outstanding-notice.tsx`). Projects: the board and the project form apply the shared status rules before sending (a refusal is explained in a toast or under the field); completing below the estimated cost asks for a reason (`completion-reason-dialog.tsx`, or a field in the form); the project page shows how much of the allocated money has been received and the completion reason.
- **Skeletons shaped like the content** (`components/ui/skeleton.tsx`, `components/page-skeletons.tsx`): `DataTable loading` keeps the real headers over placeholder rows on first load, page turns and filter changes; charts, the bell, the timeline, allocation cards, the board, the map and detail pages each have their own; every portal route has a `loading.tsx`. Background refreshes dim the rows instead.
- **Date filters default to the current month** on Donations, Payments and the Audit log (`lib/date-range.ts`): no `from` / `to` in the URL means the first and last day of the month in the display time zone; `from=any` / `to=any` means no limit on that side. The audit log opened for one record (`recordId`) has no date default.
- **Not built:** the `projects/@panel/(.)[id]` slide-over route, Storybook, `next-intl`, the OpenAPI client (`openapi-fetch`; `lib/api-client.ts` is a plain `fetch` wrapper), Web Vitals reporting.
- The UI roles column above is a guide only: sidebar entries follow permissions (`components/shell/nav.ts`).

Global: ⌘K command palette (cmdk) using `GET /v1/search`; keyboard shortcuts (`j/k` move, `Enter` open, `e` edit, `n` new, `?` help); toasts (Sonner); 30-min idle lock screen.

## 5. Data & state
- **Server state:** Server Components fetch via `lib/api-client.ts`; client islands use TanStack Query seeded with `HydrationBoundary`.
- **URL state:** filters, sort, cursor, open panel → `nuqs`.
- **UI state:** Zustand only for sidebar/palette; no global copy of server data.
- Mutations: TanStack `useMutation`; optimistic for allocations, status drags, image reorder; always `invalidateQueries` on settle.
- API errors are RFC 9457; show `title`/`detail` in a toast and map `errors[].path` to form fields.
- Money stays a **string** end-to-end; format with `Intl.NumberFormat(locale, { style: "currency", currency })`; parse inputs via `decimal.js`.

```ts
// lib/api-client.ts
import "server-only";
import { cookies, headers } from "next/headers";
import createClient from "openapi-fetch";
import type { paths } from "@hope/shared/api";

export async function api() {
  const jar = await cookies(); const h = await headers();
  return createClient<paths>({
    baseUrl: process.env.API_INTERNAL_URL!,
    headers: { cookie: jar.toString(), "x-request-id": h.get("x-request-id") ?? crypto.randomUUID() },
    cache: "no-store",
  });
}
```

## 6. Security (portal)
- Never store tokens client-side. Cookies are set by the API only.
- `proxy.ts`: redirect to `/login` when no session cookie on protected routes; set per-request nonce CSP and security headers:

```ts
const csp = [
  "default-src 'self'",
  `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
  `style-src 'self' 'nonce-${nonce}'`,
  "img-src 'self' blob: data: https://<storage-host>",
  "connect-src 'self'", "font-src 'self'", "object-src 'none'", "base-uri 'none'",
  "frame-ancestors 'none'", "form-action 'self'", "upgrade-insecure-requests",
].join("; ");
// + Strict-Transport-Security, X-Content-Type-Options: nosniff,
//   Referrer-Policy: strict-origin-when-cross-origin, Permissions-Policy: camera=(), microphone=(), geolocation=()
```
- `bff-client.ts` reads the `__Host-hope_csrf` cookie (deliberately **not** httpOnly — it is a CSRF token, not a credential) and sends it as `x-csrf-token` on POST/PATCH/DELETE. The API sets it at login/refresh.
- ESLint: `react/no-danger` error; `no-restricted-imports` for `server-only` modules in client files.
- Uploads: validate type/size client-side, strip EXIF via canvas re-encode, resize to max 2560 px, PUT to presigned URL; server re-validates.
- On 401 from BFF: attempt one `/auth/refresh`; on failure redirect to `/login`.
- No PII in analytics or Sentry (enable scrubbing).

## 7. Performance
- Streaming with `<Suspense>` per dashboard widget; skeletons match final layout.
- Lazy-load MapLibre, PDF preview, charts, image editor (`next/dynamic`).
- TanStack Virtual for lists > 100 rows. Server pagination only.
- Data grids show **20 rows per page** with Previous / Next (`components/pager.tsx`, `lib/use-cursor-pager.ts`): keyset pages, the page's cursor in the URL (`?after=`), the first page rendered on the server. No page numbers or totals (they would need OFFSET and COUNT). Changing a filter returns to the first page. Pick-lists, the projects board and map keep loading in batches ("load more"), because they need every row.
- `next/image` with responsive `sizes`; blur placeholders.
- React Compiler enabled; avoid manual memoisation unless profiled.
- `size-limit` + Lighthouse CI in CI; Web Vitals reported to `POST /v1/metrics/web-vitals`. (None of these is built. `npm run test:perf -w front-end` measures JavaScript, CLS and LCP by hand; the 170 kB budget is exceeded on all 13 screens it measures.)

## 8. Accessibility & i18n
- Radix primitives; visible focus ring (`--ring`); targets ≥ 24×24 px; charts have a data-table alternative.
- `next-intl`, English now; use logical CSS properties (`ms-`, `me-`, `ps-`) so Urdu RTL can be added.

### Shared controls as built (23 Dec 2026, FE-021)

- Short lists use Radix Select. Long lists use SearchableSelect, which filters the existing cmdk Combobox locally. Server searches still use Combobox. Both accept saved values before their options load. The kit represents empty choices internally and returns the original value, including `""`. React Hook Form connects through Controller or useController.
- DatePicker displays day first. Type `23/12/2026` or `23 Dec 2026`, or open the Sunday-first calendar and choose a month, year and day. Today uses the person’s local day. Optional dates offer Clear. The picker shows invalid text and blocks submission. Forms, filter links and API bodies keep `YYYY-MM-DD`. On money grids, omitted dates still mean the current month in Karachi and `any` means no limit.
- The first calendar open loads react-day-picker 10.0.3. Its adapter uses UTC for both directions and the kit’s theme tokens. The root provider passes the document nonce to Radix Select’s viewport. Client startup configures Zod to skip its dynamic code generation probe. Production CSP is unchanged.
- Use Checkbox, Switch, RadioGroup, Slider, Progress, Collapsible, NumberInput, SearchInput and TextTooltip from `components/ui`. Project progress saves on release. Search includes a clear button. Hidden contacts and truncated names can be explained by focus or tap. ESLint guards against bringing native controls back outside the kit.
- An open video keeps its original link across list refreshes. After a load failure it can use the renewed link. A decision in the Review viewer advances to the next waiting file and removes only the decided item from the grid selection.

## 9. Testing
- **Project WhatsApp (FE-020).** `features/project-messages/whatsapp-card.test.tsx` covers selection, validation, idempotency and delivery states. `e2e/03-screens.spec.ts` uses `e2e/project-whatsapp.ts` with the disposable WhatsApp outbox and the approved media from the review flow. The sheet and history are scanned at 360 and 1280 px in light and dark themes.
- **Shared controls (FE-021).** `src/test/controls.ts` and `e2e/helpers.ts` drive the kit. The browser suite opens each popup at 360 and 1280 px in light and dark themes. `perf/controls.spec.ts` checks the production nonce, CSP violations and calendar loading.
- **Review and project media (FE-019).** Unit tests cover decision order, conflicts, permission boundaries, rejection reasons, gallery actions and thumbnail cleanup. `e2e/03-screens.spec.ts` and `e2e/media-review.ts` follow a vendor upload through staff review, project display and donor playback. The grid, viewer, family table and rejection dialog run through axe in both themes at 360 and 1280 px.
- **Vendor portal (FE-018).** Unit tests cover all three sessions together, submit-only code checks, upload limits, cancellation, retries, decisions, family keys and access permissions. `e2e/03-screens.spec.ts` uses the seeded vendors to check setup, sign-in, renewal, access removal, sending and withdrawal. It scans the vendor pages at 360 and 1280 px in both themes.
- **Staff access and receipt senders (FE-017).** Component tests cover appointment changes, settings navigation, all three scopes, contact wording, sender availability, errors and safe retries. `e2e/04-impersonation.spec.ts` exercises scope changes, appointment, sign-in, access and removal. `e2e/receipt-whatsapp.spec.ts` checks the selected sender against the test outbox. Axe scans cover the appointment and WhatsApp dialogs at 1280 and 360 px in both themes.
- **Donor portal donation (FE-016).** Component tests in `features/donor-portal/components/donor-donation-form.test.tsx` cover donor credentials, renewal, required fields, retries, proof errors, submission privacy and refresh. `e2e/03-screens.spec.ts` follows the donor and staff through acceptance and rejection, checking the keyboard flow and axe at 1280 and 360 px in both themes. `e2e/06-donor-portal.spec.ts` covers unlinked accounts and direct entry.
- **Donation form (FE-015).** Component tests in `features/donation-form/` and `features/submissions/` cover phone checks, validation, retries, keys, link management, portal submissions, permissions and staff decisions. The proof fallback test advances past 30 seconds. `e2e/01-auth.spec.ts` checks restricted routes. `e2e/03-screens.spec.ts` follows a project manager, a new donor and the same donor returning with a different phone format. It checks duplicate references, keyboard use, privacy, and both themes at 1280 and 360 px.
- **Payment proofs (FE-014).** `features/payment-proofs/payment-proofs.test.tsx` covers uploads, validation, retries, duplicate confirmation, navigation, errors, limits and permissions. The Finance workflow in `e2e/02-workflow.spec.ts` records a PDF, opens it by keyboard from the amount and adds an image on donation detail. `e2e/03-screens.spec.ts` scans the card, upload, both file types and removal confirmation at 1280 and 360 px in light and dark.
- **Editing and permissions (FE-007).** `src/features/project-manager.test.tsx` covers permission combinations, read-only views, PATCH bodies, refreshes and errors with MSW. The project manager's existing session in `e2e/02-workflow.spec.ts` covers donor creation, donations, payments, funding and receipt issuance. `e2e/03-screens.spec.ts` scans the three edit forms in light and dark at 1280 and 360 px.
- **Vendors (FE-009).** `vendors.test.tsx` and `project-form-sheet.test.tsx` cover permissions, private search, image retries, updates and project assignments. `e2e/02-workflow.spec.ts` follows a vendor from Manager Operations to a project manager. `e2e/vendor-images.ts` answers the disposable stack’s storage requests. `e2e/03-screens.spec.ts` scans the directory, record, both sheets, CNIC viewer and switch-off confirmation at 1280 and 360 px in both themes.
- **Edit conflicts (FE-013).** The component tests exercise conflict recovery on all five forms, a live query refetch and missing-type focus. The browser workflow uses two staff sessions on one project and checks that allocations and payments do not cause false conflicts. Axe covers the warning and refreshed form in both themes at 1280 and 360 px.
- **Duplicate records (FE-012).** Component tests cover retries, keys after reopening, phone conflicts and confirming or revising a draft. The browser workflow drops successful create responses and checks the replayed IDs, then confirms duplicate donations and payments. Axe covers the confirmation in light and dark at 1280 and 360 px.
- **Donation project choice (FE-011).** `donation-project-fields.test.tsx`, `project-manager.test.tsx` and `project-form-sheet.test.tsx` cover dependent choices, paging, permission, validation and retired entries. `e2e/02-workflow.spec.ts` checks both allocation paths and the new donor count. `e2e/03-screens.spec.ts` scans the donation fields, open picker, Edit donation and Allocate at both widths in light and dark.
- **Project serials (FE-010).** `lookups-view.test.tsx`, `project-form-sheet.test.tsx` and `invalidate-project-codes.test.tsx` check field errors, permissions, suggestions and both allocation paths. `e2e/02-workflow.spec.ts` verifies the initial and updated serial on one project. `e2e/03-screens.spec.ts` checks the serial section and Set number in light and dark at 1280 and 360 px.
- **Project types (FE-008).** `lookups-view.test.tsx` and `project-form-sheet.test.tsx` cover grouping, linking, ordering, read-only access, dependent choices and projects without types. `e2e/02-workflow.spec.ts` follows a type from creation in Lookups to the project manager’s form. `e2e/03-screens.spec.ts` checks the Projects tab and Edit type dialog in both themes at 1280 and 360 px.
- **Users password resets as built (FE-006).** MSW tests cover both entry points, session wording, unsaved edits, eligibility and API errors. In `e2e/staff-invite.spec.ts`, Manager Operations requests a personal link, reloads the protected Users page and continues inviting a colleague in the same session.
- Vitest + Testing Library + MSW for components/hooks/forms.
- Storybook for every `components/ui` item in light/dark (not built).
- Playwright E2E per role: donor → donation → payment → receipt → allocation → project completion → completion report; viewer cannot see write actions; every role must pass MFA.
