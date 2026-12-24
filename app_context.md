# HOPE ERP application context

## 2026-11-26 — Read-only user impersonation

**Implemented by Codex.**

In **Users → ⋯ → Impersonate**, a designated super user can open another active user's portal in a new tab, including another admin's portal. The feature uses the super user's existing MFA-verified session. The target can be online, offline, or signing in for the first time. Starting or ending the view leaves the target's own sessions and the super user's original tab independent.

The API checks the super-user designation, parent session, and target account on each impersonated request. It applies the target's permissions to reads and blocks business and account changes. The banner identifies the user being viewed and provides **End impersonation**. Each view expires after 15 minutes. The audit log records the super user and target when a view starts or is explicitly ended.

Migration `0005_impersonation.sql` introduced the designation and impersonation tables. In the **local ERP**, `admin@hopeclub.local` (System Administrator) was designated and verified. Other deployments can designate an eligible admin using the [setup instructions](README.md#super-user-impersonation).

Type checking, lint, and the impersonation API integration test passed. A Playwright test covers the new tab and independent owner session. Its browser run is pending because the local environment blocked worker startup.

## 2026-11-26 — Full portal in views, super-user writes, read-only views for admins

**Implemented by Claude Code.**

- **Fixed: a view showed only a stripped-down dashboard.** Views used a separate minimal shell (text links, no sidebar, search or account menu). They now render the normal portal shell for the viewed user under an impersonation banner. The sidebar, ⌘K palette, `g`+key shortcuts and in-page navigation all stay inside `/view-as/<id>/…` (`usePortalNavigate`, `withViewPrefix`). The idle lock and keep-alive are left out of views, because they act on the administrator's own session.
- **Modes** (fixed when the view starts, re-checked on every request): a super user may act in any active user's portal, read and write; any other MFA-verified administrator may view active non-administrators, read only. `/auth/me` returns `canImpersonate`, `superUser`, and `viewAs.canWrite`.
- **Audit:** writes in a super user's view are recorded under the super user (`actorOf`), with the viewed user in the new `audit_log.on_behalf_of` column. The column is filled from the transaction-local `app.on_behalf_of` setting, also for import commits run by the worker. The audit explorer shows "acting as …". Background-job ownership follows the actor.
- **Never from a view:** the viewed user's password, two-step setup and sessions (`/auth/*` except `GET /auth/me`).
- Migration `0006_impersonation_modes.sql` (`impersonations.can_write`, `audit_log.on_behalf_of`), applied to the local ERP.
- Read-only views also hide receipt issue/email and allocation drag/Allocate, which were not gated before.
- The RBAC route-scan test now lists the twice-mounted business router once; it had been failing since the first impersonation change.
- Verified: typecheck, lint, all tests (215 API, 138 portal, 28 shared), and both Playwright impersonation tests (`front-end/e2e/04-impersonation.spec.ts`) run against the disposable e2e stack. The e2e seed adds `regular_admin`, a non-super administrator.
- In the local ERP, the owner's own account is a regular administrator, so it can view only non-administrators, and there are none yet. Create a finance, project manager or viewer account to try it.

## 2026-11-26 — Roles and lookups as data, super admin role, profile pictures, impersonation end tracking

**Implemented by Claude Code.**

- **No static lists in the portal.** Roles, the role → permission matrix, payment methods and status labels (payment, project, receipt, image stage, import, timeline activity) live in the database: `app.roles`, `app.permissions`, `app.role_permissions`, `app.payment_methods`, `app.status_labels`. `users.role` and `payments.method` are now text foreign keys; the `user_role` and `payment_method` enums are gone. The portal reads everything from `GET /v1/lookups` (`useLookups()`, `LookupsProvider` in the portal layout). ESLint forbids importing the old constant lists in `front-end/`. Status *codes* stay enums because triggers and money rules depend on them; only labels, tones and order are data. Status badges, map pins and the pipeline chart are coloured by the tone from the database.
- **API reads roles from the database** through a 30-second cache (`backend/src/modules/lookups/catalog.ts`): `authorize()`, the two-step requirement, `/auth/me` permissions, search, exports and beneficiaries. Permission codes stay in `packages/shared` (they guard routes); start-up fails if the database lacks one. Unknown role or payment-method codes answer 422 on the field.
- **Super admin role** (`roles.is_super`) replaces `app.super_users`. `admin@hopeclub.local` was migrated to it. Super admins are invisible to everyone else: left out of Users, role lists and the audit log (entries they made, and entries about their accounts); every other request about one returns 404. Only a super admin can grant or remove the role, checked in the API and by the `users_guard_super_role` trigger. `db:seed` creates the first account as super admin.
- **Impersonation rules are now permission-based:** a super admin can act (read and write) in any active user's portal. Anyone else with `users:manage` can view, read only, users who neither manage users nor are super admins. The Users screen shows Impersonate from the API's per-user `impersonable` flag.
- **Impersonation end tracking.** `impersonations.last_seen_at` and `end_reason` (`ended`, `closed`, `expired`, `revoked`). The banner checks in every minute; a view not seen for 3 minutes is refused. The `sweep-impersonations` maintenance job (every minute) records `ended_at` (last check-in, `expires_at`, or now) with an `IMPERSONATION_ENDED` audit entry for every view that stopped without the button.
- **Profile pictures.** `users.avatar_key`. Add or change one in New user / Edit user (JPEG, PNG or WebP, under 5 MB). The browser uploads to storage (`POST /v1/admin/users/avatar-uploads`); the API checks the bytes and stores a 256 px WebP under `avatars/<userId>/`. Shown in the top bar, account menu and Users list. Uploads need `docker compose up -d` (storage on :9000 was not running).
- Map pins now keep the `/view-as/<id>` prefix (they left the view before). The receipt PDF and the spreadsheet import read payment-method names from the database.
- `npm run db:introspect` now repairs drizzle-kit's broken output for `DEFAULT ''`.
- Migrations `0007`–`0012`, all applied to the local ERP.
- Verified: typecheck, lint, all tests (223 API, 138 portal, 27 shared) and the full Playwright suite (19 tests, including the light and dark accessibility scans) against the disposable e2e stack.

## 2026-11-26 — Fix: profile pictures could not be uploaded

**Fixed by Claude Code.**

- **Cause.** The local S3 storage (Versity Gateway on :9000, from `docker-compose.yml`) was not running. Upload URLs are signed locally without contacting storage, so the API handed one out, and the browser's upload then failed with no useful message. Because the API had started while storage was down, the bucket and its CORS rule had never been created either.
- **Fix:**
  - `ensureStorageReady()` in `backend/src/lib/storage.ts`. Before an upload URL is issued (profile pictures and project photos), it checks that storage answers, and outside production it creates the bucket and CORS rule if they are missing. This also covers storage started after the API. Otherwise it answers a clear 503 "storage unavailable".
  - The portal now shows why a picture upload failed: storage unreachable, or a refused file (`toastAvatarProblem`).
  - `docker compose up -d` started storage, Valkey and Mailpit locally. A browser-style upload from `http://localhost:3100` with a CORS preflight was verified against it.
- **Note:** keep `docker compose up -d` running while developing. Uploads, receipt PDFs and email need it.

## 2026-11-26 — Data protection: encrypted donor contacts, audited reads, fresh data, labels from the database

**Implemented by Claude Code.**

- **Donor email and phone are encrypted at rest.** Columns `email_enc`/`phone_enc` hold AES-256-GCM ciphertext, and `email_hash`/`phone_hash` hold an HMAC blind index (key derived with HKDF from `FIELD_ENCRYPTION_KEY`). `backend/src/modules/donors/contacts.ts` does the sealing and opening. The plain columns are dropped, and the unique-email rule now uses `donors_email_hash_uq`. Search matches a full email or phone number; partial matches inside an address no longer work. Receipts, emailing, exports and imports decrypt or hash as needed. Migrations `0013`–`0016` plus `npm run db:encrypt-donor-contacts`. Applied to the local ERP: 1 donor encrypted. `0016` also removed plain email and phone values from donor audit history; the audit explorer redacts the new columns.
- **Reads are audited** (`backend/src/modules/audit/reads.ts`): `VIEW` when a donor or donation is opened, a receipt previewed, or beneficiary contacts shown; `DOWNLOAD` for receipt and completion-report PDFs. Each is recorded only after the read succeeded, with the real person as actor (and `on_behalf_of` inside impersonation views). Exports were already recorded (`EXPORT_RUN`), now also with `on_behalf_of`.
- **Always fresh data.** TanStack Query `staleTime: 0` and refetch on mount, focus and reconnect ("always"). Longer per-query windows were removed; the two-step setup screen keeps its secret. The API's role and lookup cache dropped from 30 to 5 seconds.
- **Last label lists moved to the database** (migration `0017`, `status_labels` kinds `audit_table`, `audit_action`, `timeline_event`, plus import status wording and a `primary` tone): audit log filters and action badges, import statuses, donor timeline labels. Exports print database labels ("Partial", "Bank transfer") instead of codes.
- Donor search hints now say email and phone must be typed in full. The browser tests' accessibility scans wait for the page to settle (fresh data loaded, dialog animations done).
- Verified: typecheck, lint, all tests (229 API, 138 portal, 27 shared) and the full Playwright suite (19).
- Not covered yet: rows of spreadsheet imports that were never committed keep their raw cells (including emails and phones) in the staging tables. Committed imports delete them.

## 2026-11-26 — VPS deployment guide for Codex

**Written by Claude Code.**

- `hope-erp/docs/deployment-vps.md` is the source, and `HOPE-ERP_5_VPS_Deployment_Guide.pdf` (13 pages) is generated from it with `npm run docs:pdf` (`scripts/build-docs-pdf.mjs`: the project's Playwright Chromium, no new dependencies; `-- --html <dir>` also writes the HTML for review). It covers:
  - what runs on one VPS, and the owner decisions to collect first
  - code gaps to close before the first deployment
  - Hostinger and Ubuntu hardening, Caddy TLS, secrets and the environment file
  - PostgreSQL bootstrap and the first super admin, object storage with CORS, email with SPF/DKIM/DMARC
  - build and start, encrypted off-site backups with a restore drill, acceptance checks, operations, and a "never do" list
- Gaps it assigns to Codex before deploying:
  - G1: `dist/seed.js` in the `api` image, so the first super admin can be created in production.
  - G2: a single-VPS compose override (PostgreSQL, one replica each, log limits, logo mount).
  - G3: a Valkey password kept out of the process list.
  - G4: Linux backup and restore-drill scripts.
  - G5: clean-up of abandoned import staging rows.
  - G6: a production map tile provider.
- Checked while writing it:
  - BullMQ 6.7 honours a `url` connection option, so a password in `VALKEY_URL` reaches the queue and the rate limiter.
  - The API trusts one proxy hop. A CDN in front would break client IPs.
  - In production, the API does not create the bucket's CORS rule.

## 2026-11-26 — Security monitoring: attack detection, automatic IP blocks, Anomalies screen

**Implemented by Claude Code.**

- **Migration `0018`:**
  - Tables `security_events` (90-day retention), `security_anomalies` and `ip_blocks`.
  - Permission `security:manage`, granted to the super admin role only.
  - Labels `security_event`, `anomaly_kind` and `anomaly_severity`, plus audit labels.
- **`backend/src/modules/security/`:**
  - `probe.ts`: detects injection payloads in the email, code, ticket and token fields only, never passwords.
  - `monitor.ts`:
    - Blocked addresses are refused through an in-memory `BlockList`, refreshed every 10 s.
    - Responses are classified after they are sent, and events are merged and written in one-second batches.
    - Each batch runs detection with grouped queries; automatic blocks escalate for repeat offenders.
  - `routes.ts`: `/v1/security/*` for the screen, with audited block, unblock and resolve actions.
- **Wiring:**
  - `securityGuard` runs before the global rate limit; `inspectAuthPayload` runs on `/v1/auth` after body parsing.
  - The CSRF middleware marks refused origins and tokens.
  - The auth service records lockouts and stolen-session reuse.
  - The BFF now forwards `accept-language` and `sec-ch-ua*` for the client fingerprint.
  - Shutdown flushes buffered events; a `security-maintenance` job runs hourly.
- **Configuration:** new optional `SECURITY_ALLOWLIST`. Locally it is set to `127.0.0.1,::1` in `.env`, so testing attacks on your own login page records anomalies without blocking your machine. Restart `npm run dev` to load it.
- **Portal:** Admin → Anomalies (`/admin/anomalies`):
  - Anomalies grid with severity, kind, source or target, event count and block state; filters; live refresh every 30 s.
  - Events dialog.
  - Blocked addresses, with manual block (IP or CIDR, duration, reason) and unblock.
- **Speed:** measured 0.21 µs per request for the block check (with 500 blocks) and 0.36 µs per sign-in for the payload scan.
- **Verified:** typecheck, lint, all tests (243 API including 9 attack simulations and 5 detector unit tests, 138 portal, 27 shared), and the full Playwright suite (19, including accessibility scans of the new screen).
- **Not built, deliberately:**
  - Proof-of-work or CAPTCHA challenge: blocks, rate limits, lockout and MFA already cover it.
  - GeoIP/ASN lookup: needs a MaxMind account.
  - TLS fingerprints: not visible behind Caddy.
  - WAF: Coraza with the OWASP rule set is task G7 in the VPS guide.

## 2026-11-26 — Fix: a dead session cookie kept triggering "stolen session" alerts

**Fixed by Claude Code.**

- **Symptom.** `admin@hopeclub.local` was signed out at 15:10:20 by refresh-token reuse detection: a refresh token already replaced at 14:56 was presented again. Most likely a refresh was cut off while the local API restarted during development, so the rotated cookie never reached the browser. Every later visit to the sign-in page presented the same revoked token again: four more `AUTH_REFRESH_REUSE` entries and a "Stolen session" anomaly. Separately, five failed password attempts locked the account until 15:18:54. That is the lockout working as designed, and the message is identical to a wrong password on purpose.
- **Cause in code.** When a refresh failed, the API's cookie deletions were dropped by the portal (`refresh-session.ts` returned only a status), so the browser kept the dead refresh cookie.
- **Fix.** `RefreshResult` now carries `setCookies` on failure too. `proxy.ts` (page loads and `/login`) and the BFF's `/auth/refresh` pass them on, so a dead session is forgotten after one failed refresh. Test: `front-end/src/lib/server/refresh-session.test.ts`.

## 2026-11-26 — Password-reset links expire after 5 minutes

**Changed by Claude Code, at the owner's request.**

- The TTL was 30 minutes. It is now the shared constant `PASSWORD_RESET_TTL_MINUTES = 5` (`packages/shared/src/constants.ts`), used by the API (token expiry and email text) and by the portal ("Check your inbox" message).
- `hope-erp/docs/02-backend.md` is updated. `backend/test/integration/auth.test.ts` asserts the 5-minute window and the email wording.
- Links issued before the change keep their 30-minute expiry.

## 2026-11-26 — Planned: live email (build plan M9)

**Recorded by Claude Code, at the owner's request. Not implemented yet.**

- Both email flows already work end to end locally, into Mailpit only:
  - Receipts to donors: issue with "email to donor", or "Email again". The PDF is attached, there are 5 attempts with retry, voided receipts are never sent, and the email address is decrypted only at send time.
  - Password reset: forgot-password sends a single-use link that expires after 5 minutes.
- Planned work, added to `hope-erp/docs/04-build-plan.md` as **M9 — Live email**:
  - M9.1 a real SMTP provider with SPF, DKIM and DMARC.
  - M9.2 branded receipt emails, delivery state shown on the Receipts screen, and bounce/complaint handling.
  - M9.3 "password changed" and "two-step reset" notices, admin "Send reset link", and invitation emails for new users.
  - M9.4 monitoring.
- Owner decisions pending: the provider and sender domain; how long invitation links should live.
- VPS guide section 9 now points to M9 and says never to deploy Mailpit; the "never do" list gained a line. PDF regenerated.

## 2026-11-26 — Fix: an expired password-reset link still showed the password form

**Fixed by Claude Code.**

- **What the owner saw.** "The link never expires." The server did enforce the expiry: the latest link was stored with a 5-minute window, and submitting after it is refused. But the reset page showed the "choose a new password" form for any link and only said "expired" after submit, so an expired link looked usable.
- **API.** New public endpoint `POST /v1/auth/reset-password/check {token}`:
  - Answers `{ expiresAt }` while the link is usable. It is read-only and does not use the link up.
  - Answers the same 422 for unknown, used, expired and inactive-account links.
  - Rate-limited like the reset, CSRF-exempt like the other pre-session endpoints, and its `token` field is probe-inspected.
  - New `findUsableResetToken` in the auth repository; the RBAC test lists the new public route.
- **Portal (`reset-password-forms.tsx`).** The link is checked as the page opens:
  - "Checking your reset link…", then either the form with a countdown ("works for another m:ss"), or "This link has expired" with "Request a new link".
  - The page switches to expired the moment the countdown ends.
  - Success is kept above the countdown, so a finished reset never turns into "expired".
  - If the check itself fails (offline, rate-limited), the form is shown and the server decides on submit.
- **Tests:** `auth.test.ts` (check valid, unknown, used and expired) and `reset-password-forms.test.tsx` (4 states). Typecheck, lint and all tests green (243 API, 145 portal, 27 shared).

## 2026-11-26 — HOPE Club logo in the sidebar and on the sign-in screen

**Implemented by Claude Code, from the owner's logo file ("Hop-club-name plate-water 1_1 (1).png").**

- The asset is `front-end/src/assets/hope-club-logo.png`: 280×240 (2× the largest display size), transparent, palette PNG, 16 KB (the original was 107 KB). It is a static import served from `/_next/static`, cached immutably, with no runtime image processing (`unoptimized`).
- `front-end/src/components/brand.tsx` replaces the placeholder icon and text with the logo. Sizes: `sm` 36 px, `md` 52 px, `lg` 88 px; 46 px in the collapsed sidebar. "Staff portal" is shown beside it, and the alt text is "HOPE Club".
- **No background plate (owner's request).** A second asset, `hope-club-logo-on-dark.png` (12 KB), has the dark blue turned white; the light blue and the transparency are kept. It is generated from the original by blending pixels toward white by how close they are to the dark blue, so the anti-aliased edges stay smooth.
  - Dark backgrounds (navy sidebar, sign-in backdrop) use it.
  - Light backgrounds use the original, swapped for the light version in the dark theme.
  - A first version on a white plate was replaced the same day.
- Sidebar header is now 80 px tall with the medium logo; the mobile menu matches.
- Sign-in screen: large logo on the desktop backdrop, medium above the form on phones, loaded with priority (part of the first paint).
- Verified: screenshots in light and dark, desktop and phone, sidebar expanded and collapsed. Typecheck, lint, 145 portal tests, and the full Playwright suite (19, accessibility scans of every screen in light and dark).
- Not changed: receipt and report PDFs still print the logo from `ORG_LOGO_FILE` (currently unset locally). The browser tab icon (favicon) is unchanged.

## 2026-11-26 — Real-time notification bell (role-based)

**Implemented by Claude Code at the owner's request: "a real time notification bell where super user and admins get notified with every info like new donors, new donations, new payments, new projects, anomalies". Design approved by the owner before building.**

### What it does
- A bell in the top bar, next to the theme switch:
  - unread badge (99+ cap); a panel with the latest 20, then "Show older";
  - each entry has the kind's label and tone, what it is about (donor name, project title…), the amount, a second line (code, payment method, counts) with "by <name>", and "5 min. ago";
  - clicking opens the record and marks it read; there is also "Mark all read";
  - a security anomaly that arrives while the portal is open also pops up as a toast.
- Kinds:

  | Kind | Raised by | Permission needed |
  |---|---|---|
  | New donor | creating a donor | `donors:read` |
  | New donation | creating a donation | `donors:read` |
  | Payment received | recording a payment | `donors:read` |
  | New project | creating a project | `projects:read` |
  | Spreadsheet imported | committing an import (one notification per file, not per row) | `donors:read` |
  | Security anomaly | a newly opened anomaly (not repeats of an open one) | `security:manage` |

- Who receives what is data:
  - `app.role_notification_kinds` links roles to kinds; super admin gets all six, admin the five business kinds;
  - other roles get nothing and see no bell, but can be switched on by inserting rows, without code changes;
  - a subscription only counts while the role also holds the kind's permission, so anomalies stay super-admin-only even if a row is added for another role.

### Security and privacy rules
- Filtered on every read (not when written): a role change or deactivation applies at once.
- Nobody is notified of their own actions.
- A super admin's name is never shown to others (the action is shown, the name is not); a super admin sees all names.
- Never donor email or phone numbers. A notification stores ids and a few display fields; labels (payment method, anomaly kind, severity) are read from the database when shown. A deleted donor's notification disappears.
- Written in the same transaction as the change: a rolled-back change produces no notification (tested with an overpayment).
- The bell is always the signed-in person's own, also inside a view-as tab, where records open in a new tab outside the view. `/v1/view-as/:id/notifications` returns 404. The BFF never applies the view prefix to `notifications/*`.

### How real-time works
- `pg_notify('hope_notifications')` comes from a trigger on `app.notifications`, so Postgres delivers it only on commit, from the API and the worker alike. The payload is ids only.
- Each API process holds one LISTEN connection and passes events to its open Server-Sent Events streams (`GET /v1/notifications/stream`):
  - only to streams whose role receives that kind, and never to the actor;
  - each event carries the notification id only; the browser then re-reads the list through the normal permission-checked endpoint.
- Stream limits:
  - a stream ends when the access token it was opened with expires (at most 10 minutes), so a revoked session stops receiving;
  - heartbeat every 25 s;
  - at most 5 streams per user (429 beyond) and 2,000 per process.
- The browser reconnects with backoff (re-reading the list, which refreshes the session). If the stream is down, the list polls every 60 s instead.
- Request budget (found by the e2e suite tripping the 300/min per-user rate limit):
  - no re-read on the first "ready" event;
  - no re-read on window focus while live;
  - bursts of events are coalesced into one re-read (750 ms).
- New optional setting `DATABASE_LISTEN_URL`: a direct connection for the listener when `DATABASE_URL` goes through PgBouncer in transaction mode. Defaults to `DATABASE_URL`.

### Files
- **Migration:** `hope-erp/db/migrations/0019_notifications.sql`. Tables:
  - `notification_kinds`
  - `role_notification_kinds`
  - `notifications` (bigint ids, BRIN on created_at, 2 KB summary cap)
  - `notification_reads`
  - `notification_cursors` ("mark all read")
  - the NOTIFY trigger and seeds.
  - Applied locally; schema introspected; aliases in `backend/src/db/tables.ts`.
- **Backend:**
  - `backend/src/modules/notifications/{events,service,stream,routes}.ts`:
    - `notify(tx, …)`
    - list, read, read-all, purge after 90 days
    - SSE hub and listener
    - routes mounted at `/v1/notifications`, outside the view-as router
  - Hooks in `donors`, `donations`, `payments`, `projects` and `imports/service.ts`.
  - Anomalies: `security/monitor.ts` `raise()` writes the notification in the same statement, only when the anomaly is newly opened.
  - The catalog (`lookups/catalog.ts`) now also caches kinds and per-role subscriptions.
  - `server.ts` and `scripts/e2e-api.ts` start and stop the stream; new maintenance task `purge-notifications` (hourly).
  - `config/env.ts`: `DATABASE_LISTEN_URL`.
- **Shared:** `packages/shared/src/notifications.ts`.
- **Portal:**
  - `components/shell/notification-bell.tsx` (in `topbar.tsx`);
  - `features/notifications/api.ts`;
  - `lib/bff-client.ts`: the `own` option, and `bffGet` accepts init;
  - `app/bff/[...path]/route.ts`: stream passthrough without the 30 s timeout, and no view scoping for `notifications/*`;
  - `lib/format.ts`: `formatRelativeTime`;
  - `TONE_ICON` exported from `status-badge.tsx`.
- **Docs:**
  - `deployment-vps.md` and its PDF: the Caddyfile excludes the stream from `encode`; a proxy and WAF note; `DATABASE_LISTEN_URL` row; two acceptance checks;
  - `.env.example`: `DATABASE_LISTEN_URL` (commented out).
- `test/integration/rbac.test.ts`: the allow-list of session-only writes gains `POST /read-all` and `POST /:id/read` (they change only the caller's own read marks).

### Verified
- Typecheck and lint pass.
- 257 API tests, including new `test/integration/notifications.test.ts` (14):
  - who is notified; super admin name hidden; wording from the database; rollback; deleted donor;
  - anomalies super-only, also against a mis-granted subscription;
  - read, read-all and exact counts; paging; 404 for invisible ids; 422 for bad ids; 401 without a session; 404 inside a view;
  - live stream delivers ids only, to the right people; the sixth stream gets 429.
  - The import test asserts one notification per committed file, and none for a failed commit.
- 153 portal tests (bell: hidden without subscriptions, count and 99+, rows, open and mark read, mark all read, empty state; relative time) and 27 shared tests.
- 21 Playwright tests, including new `e2e/05-notifications.spec.ts`:
  - a donor added by finance appears in an admin's open bell live through the BFF, with no reload, passing the accessibility scan;
  - inside a view, the bell is the super user's own.
- Screenshots: light, dark and phone.

### Not done (possible later)
- A full notifications page with filters, and per-user mute settings.
- A notification when an IP is auto-blocked: the anomaly notification covers it.


## 2026-11-26 — "Busy" screen, one retry for short limits, office allowlist exempt from per-address limits

**Entry backfilled on 2026-11-29 by Claude Code from the code and file dates (about 6:27–6:30 PM, during the load-test work). It was missing from this log; the load-test report and the VPS guide already mention the behaviour.**

- **Portal "busy" screen.** `front-end/src/components/shell/service-busy.tsx`, used by `app/(portal)/layout.tsx`. When the session or lookups read answers 429, or 502/503/504, the layout shows "Lots of activity right now" or "The service is briefly unavailable" instead of the error page. It counts down (the API's `Retry-After`, kept between 3 and 60 s, 10 s when absent), then calls `router.refresh()`; "Try now" retries at once.
- **One retry for short waits.** `front-end/src/lib/api-client.ts`: a server-side GET that gets 429 or 503 with `Retry-After` of 3 s or less is waited out and sent once more. Longer waits and writes are never retried. A network failure becomes a 502 problem, which the layout treats as "unavailable".
- **Office allowlist and rate limits.** `backend/src/middleware/rate-limit.ts` `perIpExempt()`: addresses in `SECURITY_ALLOWLIST` skip the per-address limits (the anonymous 300/min global limit and the 50 sign-ins per 15 min per address), because many staff can share one office address. Per-account limits still apply to them: 5 tries per address and email, account lockout, the 300/min per-user budget, two-step code attempts. Password-reset requests are not exempt.
- **Rate-limit store.** `initRateLimitStore()` opens the Valkey connection before the server accepts traffic (`server.ts`), so the first requests are not counted in the in-memory fallback. It waits at most 3 s and is never fatal.
- **Tests:** `service-busy.test.tsx` (4), `api-client.test.ts` (3), and "an allowlisted office address" in `backend/test/integration/security.test.ts` (55 sign-ins from one address are never refused; one account is still refused after 5 tries).


## 2026-11-26 — Load test at 1,000 users; portal memory leak fixed; load-test report (PDF)

### Why
Production may have 700–1,000 staff. The API and the portal's production build were load-tested with 1,000 simultaneous users, and the results are written up for the team.

### Fixes found by the test
- **Portal memory leak (serious).** `front-end/src/lib/query-client.ts` set `gcTime: 5 min` for every query, including on the server. Every server request then scheduled a 5-minute timer per prefetched query, which kept that request's QueryClient and data alive for 5 minutes.
  - Effect: memory grew 192 MB → 1.3 GB in 5 minutes at 200 users. With a 384 MB heap limit the portal crashed ("JavaScript heap out of memory") after 3 minutes.
  - Fix: `gcTime: isServer ? Infinity : 5 * 60_000`, which is TanStack's own server default. Regression test: `front-end/src/lib/query-client.test.ts` (fails with the old setting).
  - Re-test: the same run with a 384 MB limit stayed flat at 235–247 MB with 0 failures. Throughput at saturation rose from 31 to 47 pages/s.
- **Portal keep-alive.** `front-end/Dockerfile` sets `KEEP_ALIVE_TIMEOUT=65000` (Next standalone reads it). Node's default 5 s is shorter than Caddy's idle connections, which can give an occasional 502. The API already used 65 s.
- **Test API keep-alive.** `backend/scripts/e2e-api.ts` now uses the production timeouts (`requestTimeout` 30 s, `headersTimeout` 15 s, `keepAliveTimeout` 65 s). Its 5 s default made 4–5 % of load-test connections time out: a test artefact, not an API fault.

### Load-test tooling
- `scripts/load-test.ps1` (`npm run load:api`) stops the whole process tree (`taskkill /T`) and anything still on :8190. Before, it orphaned the API, so the task never finished.
- `backend/load/api.k6.js` and `portal.k6.js` log every failed request (status, path, reason) as `FAILED ...`.
- New `scripts/load-test-portal.ps1` (`npm run load:portal`): runs `next build` into `.next/load` (skipped with `LOAD_SKIP_BUILD=1` if a build exists), starts the load API and `next start --port 3190 --keepAliveTimeout 65000` against it (`API_INTERNAL_URL=http://localhost:8190/v1`), then runs k6 `portal.k6.js`. `LOAD_USERS` and `LOAD_HOLD` work as for the API test.
- `front-end/next.config.ts`: optional `distDir` from `NEXT_DIST_DIR`, so a second build folder can run next to `next dev`. This replaces the temporary line the e2e runs used to add.
- `.gitignore`: `load/.portal-summary.json`, `load/.portal.log*`.

### Results (full write-up: `hope-erp/docs/load-test-report.md` → `HOPE-ERP_6_Load_Test_Report.pdf`)
- **API, 1,000 users:** 75,057 requests, 0 failures. p95: page data 6.1 ms, screen reads 20.7 ms, writes 25.4 ms. About 0.5 core and 237 MB.
- **Live streams:** 40 held, 0 refused, every event delivered.
- **PostgreSQL:** 291 tx/s, about 0.5 core, 99.99 % cache hits, at most 5 of 10 pool connections busy, 0 deadlocks.
- **Portal, 200 users:** 15.4 pages/s, p95 218 ms, 0 failures, 0.75 core.
- **Portal, 1,000 users:** saturated at 47 pages/s on average (about 60 at full load), median 6 s, 0 failures, about 1.5 cores, memory 207–608 MB under a 512 MB heap cap.
- **Finding, not fixed yet:** donations, donors and projects are read in full on most page views. Causes: `v_project_funding` aggregates every project, the dashboard's outstanding total, and the donor "contains" search. This is cheap at today's size; the report recommends fixing it before about 100,000 donations.

### Recommendations in the report (not yet applied to `deployment-vps.md`)
- KVM 4 minimum, KVM 8 for heavy simultaneous use.
- 2 portal replicas behind Caddy, which contradicts G2's "replicas 1".
- `NODE_OPTIONS=--max-old-space-size=512` and an approx. 768 MB container limit for the portal.
- `SECURITY_ALLOWLIST` for the office address.
- Re-run `npm run load:portal` on the VPS before go-live.

### Verified
- Typecheck and lint pass; 166 portal tests pass (the new regression test included).


## 2026-11-26 — List queries indexed, project funding per page, VPS guide v2 (sizing from the load test)

### Why
The load test showed most list screens reading and sorting whole tables to return 50 rows. Query plans captured with `auto_explain` on 20,000 donations, 15,000 payments, 5,000 receipts and 10,000 allocations:

| Screen | Before | After |
|---|---|---|
| donors | 2.6 ms | 0.2 ms |
| donations | 19.8 ms | 0.8 ms |
| payments | 22.0 ms | 0.8 ms |
| receipts | 14.4 ms | 0.5 ms |
| projects | 19.7 ms | 2.4 ms |
| dashboard outstanding | 8.2 ms | 2.2 ms (index-only) |

- Donor search at 200,000 donors: 173 ms → 6 ms.

### Database (migrations `0020`–`0026`, one `CREATE INDEX CONCURRENTLY` each, applied locally, schema re-introspected)
- `donors_list_idx`: donors (created_at DESC, id DESC) WHERE deleted_at IS NULL.
- `donations_list_idx`: donations (donation_date DESC, id DESC).
- `payments_list_idx`: payments (payment_date DESC, id DESC).
- `receipts_list_idx`: receipts (created_at DESC, id DESC).
- `projects_list_idx`: projects (created_at DESC, id DESC).
- `donors_code_trgm_idx`: GIN trigram on donor_code. The search's `donor_code ILIKE 'x%'` branch had no index, so the whole OR fell back to a full scan.
- `donations_outstanding_totals_idx`: (currency) INCLUDE (amount, amount_paid) WHERE status IN ('pending','partially_paid'). Gives the dashboard's live outstanding total an index-only scan; it is still proportional to the number of unpaid donations, by design (always-fresh).

### Code
- `backend/src/modules/projects/repository.ts`: funding figures are computed with `JOIN LATERAL` per listed project (same formulas as `v_project_funding`), not by joining the view, which aggregated every project on every page. Checked identical to the view on the load data (0 differing rows). The view stays for reporting.
- `backend/test/integration/allocations.test.ts`: a new test covers the list's per-row funding (allocated, gap, distinct donors over 3 allocations from 2 donors) and an unfunded project that must still be listed. 259 API tests in total.
- `backend/scripts/e2e-api.ts` load seed: adds 15,000 payments, about 5,000 receipts and 10,000 allocations, so the payments, receipts and funding screens are measured on real volumes. It also sets `search_path = app, public` for the superuser seed connection, which the money triggers need.
- `backend/load/api.k6.js`: finance users also open the receipts list (it needs `receipts:issue`).
- `docker-compose.prod.yml`, portal:
  - `ports: 127.0.0.1:3000-3001:3000` (one port per replica: two replicas on one port could never start);
  - `NODE_OPTIONS=--max-old-space-size=512`;
  - `deploy.resources.limits.memory: 768m`.
  - `docker compose config` validates.

### VPS guide v2 (`hope-erp/docs/deployment-vps.md` → `HOPE-ERP_5_VPS_Deployment_Guide.pdf`)
- **D1:** KVM 4 minimum for 700–1,000 staff, KVM 8 for heavy simultaneous use, KVM 2 only for a pilot.
- **D10 (new):** the office IP, for `SECURITY_ALLOWLIST`.
- **G2:**
  - 2 portal replicas (was 1); api 1 (2 on KVM 8); worker 1.
  - Portal memory settings.
  - PostgreSQL settings (shared_buffers, effective_cache_size, work_mem, random_page_cost) and `pg_stat_statements`.
  - A connections budget.
- **G8 (new):** make the load-test scripts run on Linux. They are Windows-only today.
- **Caddy:** `reverse_proxy 127.0.0.1:3000 127.0.0.1:3001` with `least_conn`, `lb_try_duration 5s` and `fail_duration 30s`, plus a keep-alive note.
- **Firewall and `ss` checks:** now name both ports.
- **Section 12:** new **Capacity** checks (stop one replica; portal load test at 200 users on the chosen plan; replica memory).
- **Section 13:**
  - weekly portal restart count;
  - monthly slowest queries from `pg_stat_statements`.


## 2026-11-26 — Data grids: 20 rows per page with Previous / Next (keyset)

### Why
The owner asked for at most 20 rows at a time in every data grid. "Load more" kept adding 50-row batches. Each return to the tab refetched every loaded batch (data is always fresh), and every batch was rendered on the server for the first page. Keyset pages of 20 keep each request and each server render small. No OFFSET and no totals, because those would bring back the full scans removed by migrations 0020–0026.

### What changed
- **Grids:** donors, donations, payments, receipts, projects (table view), users, audit log and security anomalies show 20 rows per page.
  - The footer reads "Showing 21–40 donors" with Previous and Next (`front-end/src/components/pager.tsx`).
  - The page position is in the URL (`?after=<cursor>`). The page in the URL is rendered on the server (`prefetchGridPage`), so a reload or a shared link opens the same page.
  - Previous works from the cursors already visited (`front-end/src/lib/use-cursor-pager.ts`), with no API change. A page opened from a link has no number; its back button reads "First page".
  - Changing any filter returns the grid to page 1 by itself: the pager remembers which filters its trail belongs to, so no filter control has to reset it.
  - An emptied later page (after a delete) says so, instead of showing "No donors yet".
- **Unchanged on purpose:**
  - The projects board and map, the allocations screen, the reports project picker, donor detail and the receipt dialog keep loading in batches of 50 ("load more"), because they need every row.
  - The bell keeps its own list.
- **Cache:**
  - Grid pages are cached under `<feature>.page(filters, cursor)` = `[…, "list", filters, "page", cursor]`, inside the existing `lists()` prefix, so every invalidation still reaches them.
  - The optimistic updates that walk every cached list (board drag in `use-projects.ts`, allocation in `use-allocations.ts`) now go through `front-end/src/lib/list-cache.ts` (`mapListRows`), which handles both shapes.
- **API:** the default `limit` is now 20 (`packages/shared/src/common.ts`); the maximum stays 100. Every portal caller passes its own limit. Docs updated: `02-backend.md` (conventions), `01-frontend.md` §7.
- **Tests:** `pager.test.tsx` (6), `use-cursor-pager.test.ts` (4), `list-cache.test.ts` (3); the shared pagination test now expects 20.
- **Formatting:** Prettier (the repo's `.prettierrc.json`, as `npm run format`) was run over the touched feature folders. It also reformatted, layout only, some files this change did not otherwise edit:
  - views: `allocations-view.tsx`, `donation-detail-view.tsx`, `donor-detail-view.tsx`, `import-view.tsx`, `project-detail-view.tsx`, `reports-view.tsx`;
  - api files: `auth`, `campaigns`, `imports`, `notifications`, `allocations`;
  - `packages/shared/src/common.ts`.

### Verified
- Typecheck and lint pass. Tests: 259 API, 179 portal (13 new), 27 shared, 21 Playwright e2e.
- The e2e portal logs 3 hydration warnings about Radix `aria-hidden` attributes. They were already present in the 6:20 PM run before this change; they are not caused by pagination and are still open.


## 2026-11-26 — Final load-test figures with 20-row pages; report v3

- `scripts/load-test-portal.ps1`: `NODE_OPTIONS` (the heap cap) now applies only to `next start`. The build's type check and the load-test API no longer inherit it; a 384 MB cap had made the build run out of memory.
- Clean runs on an idle machine, paginated production build:
  - **200 users:** 4,884 pages, 0 failures, median 20 ms, p95 43 ms; portal 0.29 core, 157–232 MB; database 4 % of a core.
  - **1,000 users:** 24,401 pages, 0 failures, median 42 ms, p95 148 ms (was 536 ms before pagination); 77 pages/s; portal 1.13 cores, 195–333 MB; database 16 % of a core.
  - Pages are about 103 KB (was 150 KB).
  - An earlier 1,000-user run showed p95 2.3 s. The dev server was recompiling on the same machine during it; the clean rerun is the one reported.
- `hope-erp/docs/load-test-report.md` v3, rebuilt as `HOPE-ERP_6_Load_Test_Report.pdf`. It adds results by number of users (200 and 1,000) for the portal, API and database, the portal's progression through each fix, a section on what was not load-tested, and section 10, a verdict on expected production behaviour.
- `front-end/next-env.d.ts`: `next build` in `.next/load` rewrites it to that folder's types. It was restored to the `.next/dev` paths. The script does not restore it yet: after running `load:portal`, restart `npm run dev`, which rewrites the file.


## 2026-11-26 — Static security audit (SAST): CONDITIONAL PASS

- `security-audit-report.md` and `security-audit-report.pdf` (project root). This was a read-only review; no application source was changed.
- **Verdict:** CONDITIONAL PASS. No Critical or High findings; **no SQL injection**: all queries are parameterised, identifiers come from allowlists, and `sql.raw` is banned.
- **Medium:**
  - M1: access tokens stay valid up to 15 minutes after deactivation, a role change or session revocation (no live-session check).
  - M2: TOTP codes can be reused within the ±30 s window, and MFA tickets are not single-use.
  - M3: vulnerable dev/test dependencies (`npm audit`: 2 critical and 14 moderate in Vitest, testcontainers and drizzle-kit; `--omit=dev`: 0).
- **Low:**
  - L1: default role passwords in `db/bootstrap/roles.sql`.
  - L2: dev compose publishes Valkey, storage and Mailpit on 0.0.0.0.
  - L3: Valkey has no password in production (guide G3).
  - L4: modulo bias in recovery-code generation.
  - L5: account lockout can be triggered by others.
- **Informational:** I1, the CSP's `style-src-attr 'unsafe-inline'`.
- Remediation plan in report section 6; none applied yet.


## 2026-11-26 — Security audit Medium findings M1–M3 resolved; report v2

### M1: access tokens honoured only while the sign-in is live
- New `backend/src/modules/auth/live-session.ts`. `liveSessionRole(sid, userId)` returns the account's role only while its session family has an unrevoked refresh session and the account is active. It runs one parameterised query, cached per process for 15 s.
- `middleware/authenticate.ts` accepts a token only when that role equals the token's role.
- The repository revoke functions (`revokeSessionById`, `revokeFamily`, `revokeAllForUser`, `revokeOtherFamilies`) clear the cache, so the token is refused at once on that process and within 15 s on the others.
- `notifications/stream.ts`: an open stream re-checks its sign-in every 30 s and closes when it has ended.
- `backend/scripts/e2e-api.ts` load mode now creates a real `refresh_sessions` row behind each minted token.

### M2: authenticator codes and sign-in tickets are single-use
- Migrations: `0027_mfa_replay_guard.sql` (`app.mfa_guard`: last accepted TOTP time step per user) and `0028_mfa_used_tickets.sql` (`app.mfa_used_tickets`: the jti of each ticket that completed a sign-in, purged after 10 minutes).
- `auth/service.ts` verifies codes with otplib's `afterTimeStep`.
- `auth/repository.ts` `claimMfa()` records the ticket and advances the step in one transaction. A refused code rolls back, so the next code works on the same ticket.
- Parallel sign-ins on two devices still both complete.
- Test helpers hand out a fresh time step per code: `backend/test/helpers.ts` keeps it in memory; `front-end/e2e/helpers.ts` keeps it in `e2e/.auth/totp-steps.json`, because Playwright reloads modules per spec file.

### M3: `npm audit` now reports 0 vulnerabilities (was 16, 2 critical; all in dev tooling)
- vitest ^3.2 → ^5.1.2 (backend, front-end, shared).
- testcontainers and @testcontainers/postgresql ^11 → ^12.2.2.
- Root `package.json` `overrides`:
  - `@esbuild-kit/core-utils` → `esbuild >=0.25.0` (under drizzle-kit 0.31; resolves to 0.28.2);
  - `glob@^10.0.0` → `^14.0.6` (under testcontainers' archiver-utils).
- exceljs's own archiver copies are untouched: they use glob 7 and are not affected.
- Checks: no invalid or missing packages; argon2 and sharp load; drizzle-kit schema output is byte-identical.
- Note: npm 11 blocks dependency install scripts by default ("allowScripts"). Existing native builds were unaffected.

### Tests
- New in `auth.test.ts` (9):
  - code replay refused; the next code works;
  - one session per ticket;
  - parallel sign-ins both complete;
  - concurrent same code opens exactly one session;
  - a token is refused right after logout, logout-all, deactivation and a role change;
  - a session still works across a refresh.
- `rbac.test.ts`: the forged mfa:false token now has a live session row, so the test still proves `mfa-required`.
- `impersonations.test.ts`: a signed-out super user's old token now gets 401, which is stricter than the 403 it used to get.

### Verified
- Typecheck and lint pass. Tests: 268 API, 179 portal, 27 shared, 21 Playwright e2e.
- 50-user API load smoke test: 0 failed requests, live streams OK.
- Pre-existing, not part of lint scope: `front-end/e2e/04-impersonation.spec.ts:15` uses an `import()` type annotation that the ESLint rule forbids.

### Report
- `security-audit-report.md` / `.pdf` v2: M1–M3 marked resolved, with changes and verification. The verdict stays CONDITIONAL PASS because the Low findings (L1–L5) and I1 are still open.


## 2026-11-26 — Security audit report: remediation status tables

- `security-audit-report.md` / `.pdf`, section 1, now has three tables:
  - "Remediation status at a glance": 3 resolved, 6 remaining, 0 blocking.
  - **Resolved findings**: M1–M3, with severity, CWE, what was done, the files, and how each was verified.
  - **Remaining findings**: L1–L5, I1 and the CI audit gate, with risk today, recommended fix, effort and timing.
- Rendered with a temporary script that reuses the `docs:pdf` converter, deleted afterwards. Documentation only; no code change.


## 2026-11-26 — Security audit L1–L4 resolved; report v3, VPS guide v3

### Fixes
- **L1:** `hope-erp/db/bootstrap/roles.sql` creates `hope_migrator` and `hope_app` without passwords.
  - Development passwords are set only by `db/setup-local.sql` (local) and the new `backend/scripts/lib/dev-roles.ts` `setDevelopmentRolePasswords()`. It is called after `migrate()` in `backend/test/global-setup.ts` and `backend/scripts/e2e-api.ts`, and is not part of the migrate image.
  - Existing local databases are unaffected, because their roles already exist.
  - VPS guide §7 sets real passwords through psql variables and checks that no role is left without one. §12 checks that the dev password fails.
- **L2:** every port in `docker-compose.yml` and `hope-erp/docker-compose.yml` is published on `127.0.0.1` only. Takes effect on the next `docker compose up -d`.
- **L3:** in `docker-compose.prod.yml`, Valkey requires `VALKEY_PASSWORD` (letters and digits only).
  - The container writes it to `/tmp/valkey.conf`, so it never appears on a command line.
  - `VALKEY_URL` is `redis://:${VALKEY_PASSWORD}@valkey:6379`.
  - The healthcheck authenticates with `REDISCLI_AUTH`.
  - Verified with the production file's hardening: the service is healthy, answers `NOAUTH` without the password, and the password is absent from the process list.
  - Checked that ioredis (`new Redis(url)`) and BullMQ 6.7 (`new IORedis(url, rest)`, where the URL wins over its defaults) both take the password from the URL. A plain ioredis `{url}` options object would be ignored; the code does not use one.
  - VPS guide G3 is marked done; §6.3 and §12 updated.
- **L4:** `generateRecoveryCodes()` uses `crypto.randomInt`. It is exported with `RECOVERY_CODE_ALPHABET` and tested by the new `backend/src/modules/auth/recovery-codes.test.ts` (uniformity ratio below 1.08; the old method scores about 1.18).

### Docs
- README (roles and passwords; compose ports on 127.0.0.1), `.env.example` (Valkey password in production), runbook §first deployment, VPS guide v3 (version line, G2, G3, §6.3, §7, §12).
- Security report v3: 7 of 9 resolved. Still open: L5 and I1, plus the CI `npm audit` gate. Verdict remains CONDITIONAL PASS.
- PDFs rebuilt.

### Verified
- Typecheck and lint pass. Tests: 270 API, 179 portal, 27 shared, 21 Playwright e2e.
- `next-env.d.ts` restored after the e2e run.


## 2026-11-26 — Fix: browser uploads would have failed in production (S3_SSE)

### Bug
- `docker-compose.prod.yml` defaulted `S3_SSE` to `AES256`, so the encryption setting was always on in production.
- `lib/storage.ts` `presignedPutUrl()` added `ServerSideEncryption` to the signed PUT. That made `x-amz-server-side-encryption` a signed header, which the portal's upload `fetch` does not send.
- Result: storage would have rejected every avatar and project-photo upload. It was not visible locally because `S3_SSE` is unset there.

### Fix
- `presignedPutUrl()` no longer includes SSE. Quarantined uploads rely on the bucket's default encryption at rest. `put()`, which writes the kept files (receipts, reports, processed images, avatars), still applies `S3_SSE` when it is set.
- `config/env.ts`: an empty `S3_SSE` is treated as unset.
- `docker-compose.prod.yml`: `S3_SSE: ${S3_SSE:-}`.
- New `createS3Storage(config)` export, used by the tests.

### Tests
- New `backend/src/lib/storage.test.ts` (3):
  - signed upload headers are content-length, content-type and host only, for no SSE, AES256 and aws:kms; this test fails with the old code;
  - an empty or unset `S3_SSE` gives no encryption, and `AES256` is kept;
  - an unknown value is refused.
- Real check against the local storage server: a browser-style PUT with `S3_SSE=AES256` configured was accepted (200).

### Docs
- VPS guide §6.3 `S3_SSE` row (PDF rebuilt) and `.env.example`.

### Verified
- 273 API tests pass; typecheck and lint pass; prod compose validates (`S3_SSE: ""` when unset).


## 2026-11-27 — Abandoned uploads in quarantine/ are cleaned up

### Why
- Browser uploads (avatars, project photos) land under `quarantine/` and are moved out when the user saves.
- An upload that was chosen but never saved stayed there forever.

### Code
- New `backend/src/lib/quarantine-sweep.ts` `purgeAbandonedUploads()`:
  - deletes keys under `quarantine/` last modified more than 24 hours ago (upload links last 5 minutes, so nothing in use is touched);
  - at most 500 deletions per run, 8 at a time;
  - uses single deletes, which every S3-compatible store supports (batch delete needs provider-specific checksums);
  - re-checks the prefix and rejects `..` before deleting anything;
  - logs counts only, never keys;
  - skips when storage is not configured or cannot list.
- `ObjectStorage.listKeysOlderThan?()` (optional): S3 implementation with `ListObjectsV2`, at most 20 pages per run. The test `memoryStorage` implements it and records `lastModified`. The e2e and receipts test doubles need no change.
- New maintenance task `purge-uploads` (`jobs/processors.ts`), scheduled every 6 hours in `server.ts`. With Valkey it is a single repeatable job across replicas.

### Tests
- New `backend/src/lib/quarantine-sweep.test.ts` (4):
  - old quarantine uploads are removed; fresh uploads, published avatars and photos, and receipts are kept;
  - nothing outside `quarantine/` is deleted, even if listed;
  - failures are counted and retried on the next run;
  - storage that cannot list is skipped.
- Real check against the local storage server, using probe keys only: listing respects the age cutoff and the maximum, and the probes were removed. The developer's real uploads were not touched.

### Docs
- VPS guide §8A:
  - step 2: the key needs list permission;
  - new step 6: a bucket lifecycle rule expiring `quarantine/` after 1 day, including non-current versions when versioning is on, and never for the whole bucket;
  - 8B note and "Done when" updated.
- Security report §5: file-uploads controls (encryption-neutral upload links; abandoned uploads expire).
- PDFs rebuilt.

### Verified
- 277 API tests pass; typecheck and lint pass.


## 2026-11-27 — Notification bell: smaller count badge, rings every 3 s

- `front-end/src/components/shell/notification-bell.tsx`:
  - The count badge is now 14 px (`h-3.5 min-w-3.5`, 9 px tabular digits, 1.5 px surface ring), down from 18 px with 10 px text. It sits in the 40 px button's corner and overlaps only the tip of the 18 px bell (about 15 % instead of a third), so the bell stays visible. "99+" still fits.
  - `RING_EVERY_MS` changed from 12 s to 3 s while anything is unread: a 1 s swing, then 2 s still.
  - Unchanged: it rings at once when a new notification arrives; it does not ring while the panel is open or the tab is hidden; reduced motion is respected; screen readers get the count through the polite live region, not the animation.
- Test updated: "rings again every 3 seconds" uses `RING_EVERY_MS`. 10 bell tests pass; typecheck and lint pass.


## 2026-11-27 — Two-step verification required for every role

### Why
- Until now only super admin, administrator and finance required an authenticator.
- Viewers and project managers can read donors (names and contact details), donations and projects, so a stolen password there exposes personal data.
- The owner chose mandatory two-step for everyone, enforced immediately. The app is not live yet, so no grace period was needed.

### Changes
- Migration `0029_mfa_required_for_all_roles.sql`: sets `mfa_required = true` for every role, and the column default is now true, so a new role requires it unless switched off deliberately. Applied locally. The catalog cache (5 s) picks it up without a restart.
- `auth/service.ts` `rotateRefresh()`: a session without two-step for a role that requires it is no longer refreshed. Its family is revoked and the call returns 401 "Two-step verification is now required". That covers both a requirement switched on and a role change.
- Portal:
  - `lib/auth.ts`: `getSession()` turns a 403 `mfa-required` into a redirect to `/login?next=…&reason=two-step`.
  - `lib/bff-client.ts`: a 403 `mfa-required` on a client request also redirects (not inside a view); an ordinary 403 does not.
  - `lib/safe-next.ts`: `loginUrl(next, reason?)`.
  - `app/(auth)/login/page.tsx`: shows an info notice when `reason=two-step`.
  - The existing set-up screen (QR code, recovery codes) follows the password step.
- `backend/scripts/e2e-api.ts`: load-test sessions are minted with `mfa: true`. The e2e seed already gives every role that requires two-step an authenticator.

### Tests
- Updated to the new rule:
  - viewer sign-in is password then code, with cookie checks on the MFA response;
  - the lockout counter resets after the full sign-in;
  - every role requires MFA;
  - a new viewer must enrol at first sign-in.
- New:
  - a session from before the switch gets 403 `mfa-required`, its refresh gets 401 and the family is revoked, and the next login requires enrolment (`auth.test.ts`);
  - `bff-client` redirects with the reason on `mfa-required` but not on an ordinary 403;
  - `loginUrl` carries the reason.

### Docs
- `02-backend.md` (MFA row and authorize), `01-frontend.md`, runbook (roles, adding a colleague), README, VPS guide §12, security report §5.
- PDFs rebuilt.

### Verified
- 278 API, 181 portal and 21 Playwright e2e tests pass; typecheck and lint pass.
- Local effect: `staff@hopeclub.local` (viewer, not enrolled) is asked to set up an authenticator at the next sign-in. A session already open is sent to sign in at its next request.


## 2026-11-29 — Context documents brought in line with the code

**Done by Claude Code, at the owner's request. Documentation only; no application code changed, so no tests were run.**

### What was checked
- Every file's modification time against this log: no code is newer than the last entry (2026-11-27, two-step for every role).
- The route list, modules, environment variables, permissions, portal routes and migrations `0001`–`0029`, against the spec documents.

### Gaps found and closed
- **This log:** one change had no entry: the "busy" screen, the one retry for short limits, and the office allowlist's exemption from per-address rate limits. Backfilled above under 2026-11-26.
- **`hope-erp/docs/03-database.md`:** it described only `0001`. New section 10 lists what migrations `0002`–`0029` changed, with corrections to the earlier sections (roles and payment methods as tables, encrypted donor contacts, new tables and indexes). The enums row in §1 is corrected.
- **`hope-erp/docs/02-backend.md`:**
  - §2: modules, jobs and maintenance tasks as built.
  - §3: ports 8180 / 3100 and the variables added since.
  - §4: `securityGuard`, `inspectAuthPayload`, the live-session check and the allowlist exemption.
  - §6: `security:manage`, the `super_admin` role, and the matrix being data.
  - §8: the routes added since (lookups, impersonation and `/view-as`, notifications, security, avatar uploads, reset-link check, and others), and what the table lists but is not built (`DELETE /allocations/:id`, OpenAPI).
- **`hope-erp/docs/01-frontend.md` §4:** the screens and shell features added since, and what the spec lists but is not built (slide-over panel route, Storybook, `next-intl`, OpenAPI client, Web Vitals reporting).
- **`hope-erp/docs/04-build-plan.md`:** M7.2 and M7.3 notes updated (dev advisories resolved, load tests done); new section "Built outside the milestones" pointing here. No checkbox was changed.
- **`hope-erp/CLAUDE.md`:** an "As built" table mapping the spec's folder names, ports and commands to the real ones.

### Not changed
- The root README was read in full and matches the code. The runbook, VPS guide, load-test report and security report were last saved together with the latest code change; they were not re-checked line by line.
- `hope-erp/README.md` and `hope-erp/.env.example` are the original specification pack and still describe the planned layout.
- The PDFs were not rebuilt: `npm run docs:pdf` covers the VPS guide and the load-test report, which did not change. The three specification PDFs (`HOPE-ERP_1`–`3`) are the original proposal documents and do not include the "as built" notes.

## 2026-11-29 — Two-step codes: clock tolerance reduced from 30 to 15 seconds

**Changed by Claude Code, at the owner's request.**

### Why
- The owner signed in with a code about 2 seconds after the authenticator had replaced it and asked whether that was a weakness. It was the designed clock tolerance (30 s either side, as RFC 6238 suggests), and codes were already single-use. The owner chose a stricter window.

### Change
- New shared constants in `packages/shared/src/constants.ts`: `TOTP_STEP_SECONDS = 30` and `TOTP_TOLERANCE_SECONDS = 15`.
- `backend/src/modules/auth/service.ts` `totpStep()` uses `TOTP_TOLERANCE_SECONDS` (was a literal 30). It is now exported and takes an optional time to check against, for tests only.
- Effect: a code works for up to 15 s after the authenticator replaced it (was 30 s), and the next code is accepted up to 15 s early (was 30 s). A phone whose clock is more than 15 s off will be refused; the fix is to turn on automatic time on the phone.
- Unchanged: codes and sign-in tickets are single-use; 10 code attempts per 15 minutes per account; recovery codes.

### Test helpers
- `backend/test/helpers.ts` and `front-end/e2e/helpers.ts` `totp()` handed out the next step's code for a second sign-in in the same 30 s, which relied on the old window. They now wait until that code is inside the 15 s window (1 s margin). The e2e helper keeps its own copy of the two numbers, with a comment pointing at the shared constants.

### Tests
- New `backend/src/modules/auth/totp-window.test.ts` (5): the current code works for its whole 30 s; an expired code works at +2 s and +14 s and is refused from +15 s; the next code is refused until 15 s before it appears; a code two steps old and an already-used code are refused.

### Docs
- `hope-erp/docs/02-backend.md` §5, MFA row.

### Verified
- Typecheck and lint pass; 283 API tests pass (278 + 5 new).
- Not run: the Playwright e2e suite (its helper changed) and the portal and shared unit tests (no portal source changed; shared gained two constants).
- Restart `npm run dev` to load the new value.

## 2026-11-29 — Date filters default to the current month (Donations, Payments, Audit log)

**Implemented by Claude Code, at the owner's request: From and To show the start and end of the current month by default; the user can change them.**

### Behaviour
- The three grids with From / To filters (Donations, Payments, Audit log) open on the current month: From is the 1st, To is the last day. The fields show those dates, and the list, the page rendered on the server and the Export menu all use them.
- The user can pick any other dates. Emptying a field means no limit on that side.
- Two buttons next to the fields:
  - **All dates** (shown while a date limit applies) removes both limits.
  - **Reset to this month** (shown once anything differs from the default) clears the other filters and returns to the current month. It replaces "Clear".
- The month is taken in the portal's display time zone (`DISPLAY_TIME_ZONE`, Asia/Karachi), so the server and the browser agree and the month changes at midnight Pakistan time.

### How it is stored
- Nothing in the URL means the default, so a bookmark of `/donations` always follows the current month.
- An emptied field is `from=any` or `to=any`. A chosen date is `from=2026-01-01` as before. A date equal to the default is left out of the URL.
- The API is unchanged: it still shows everything when no dates are sent.

### Exceptions, so nothing is hidden by surprise
- The dashboard's "donations not fully paid" link now opens `/donations?status=pending&from=any&to=any`; with the month default it would have hidden older unpaid donations.
- The audit log opened for one record (`?recordId=…`) has no date default: a record's history is not limited to this month.
- Not affected: the dashboard's recent donations, donor detail, the payment dialog's outstanding donations, and the other grids (they have no date filters).

### Files
- New `front-end/src/lib/date-range.ts`: `currentMonthRange()`, `resolveDateRange()`, `dateParam()`, `ANY_DATE`.
- `features/donations/components/donations-view.tsx`, `features/payments/components/payments-view.tsx`, `features/audit/components/audit-view.tsx`; `features/audit/api.ts` (`resolveAuditFilters()`).
- Server pages `app/(portal)/donations/page.tsx`, `payments/page.tsx`, `admin/audit/page.tsx` resolve the same range, so the first page still arrives rendered.
- The audit log's date fields now limit each other (From cannot be after To), as the other two grids already did.
- `features/dashboard/components/dashboard-overview.tsx` (the link above).
- `hope-erp/docs/01-frontend.md` §4.

### Verified
- Typecheck and lint pass; 191 portal tests pass, including new `front-end/src/lib/date-range.test.ts` (10): month ends and leap years, the Karachi month and year boundary, chosen dates, emptied fields, unreadable values, no default when asked for none.
- Not verified in a browser: the Playwright suite was not run because the owner's `npm run dev` was running (the suite needs it stopped), and no signed-in session was available. Run `npm run test:e2e` after stopping dev; it also exercises the two-step test helper changed earlier today.

## 2026-11-29 — Skeleton loading in the shape of each component

**Implemented by Claude Code, at the owner's request: while data loads, every grid, chart, notification list and page shows a skeleton shaped like what is loading.**

### Before
- One generic placeholder (rows of equal bars) stood in for everything: grids, detail pages, the timeline, allocation cards, the report builder. Charts were a plain block, and the bell showed the text "Loading…".
- Changing a filter or turning a page kept the old rows on screen, dimmed, until the new ones arrived.

### Now
- **Data grids** (Donors, Donations, Payments, Receipts, Projects table, Users, Audit log, Anomalies, Blocked addresses): `DataTable` has a `loading` prop. The real column headers stay and the body shows placeholder rows built from that grid's own columns (alignment, columns hidden on small screens, a button-sized block for the actions column). It applies on first load, on Next / Previous and when a filter changes. A pager placeholder shows on first load; on page turns the real pager stays, so keyboard focus is not lost.
- **Not shown on background refreshes** (returning to the tab, the 30-second refresh on Anomalies): the rows stay and dim slightly, as before. A skeleton there would flash on every tab switch.
- **Dashboard:** figure cards, a bar chart with axis, bars, month labels and legend, a donut with its legend list, and the recent-donations table.
- **Notification bell:** rows with unread dot, badge, time, subject and byline; also for "Show older".
- **Allocations:** donation cards (text, badge, Allocate button) and project cards (code, title, badge, funding bar).
- **Donor, donation and project pages:** breadcrumb and title, details card with icon rows, table cards, and the donor timeline as a timeline.
- **Projects board and map:** status columns with project cards; a map canvas with pins and zoom control.
- **Reports:** summary box, buttons and the document preview.
- **Opening a page:** every portal route has its own `loading.tsx` with the layout of that page (15 new files); before, all routes shared one table-shaped placeholder.
- Small tables inside cards (payments of a donation, funding sources, beneficiaries, imports, anomaly events) use the improved `TableSkeleton`: a header band and rows of varied widths.

### Accessibility
- Each group of placeholders is one `role="status"` named "Loading …"; the bars are hidden from screen readers. The existing reduced-motion rule stops the shimmer.

### Files
- `front-end/src/components/ui/skeleton.tsx`: the kit (`SkeletonGroup`, `TableSkeleton`, `PagerSkeleton`, `PageHeaderSkeleton`, `FilterBarSkeleton`, `KpiSkeleton`, `BarChartSkeleton`, `DonutSkeleton`, `LegendSkeleton`, `NotificationListSkeleton`, `TimelineSkeleton`, `DetailRowsSkeleton`, `CardListSkeleton`, `BoardSkeleton`, `MapSkeleton`, `FormWithPreviewSkeleton`).
- New `front-end/src/components/page-skeletons.tsx`: `GridPageSkeleton`, `DashboardPageSkeleton`, `DashboardChartsSkeleton`, `DetailPageSkeleton`, `AllocationsPageSkeleton`, `CardPageSkeleton`.
- `front-end/src/components/data-table.tsx`: `loading`, `skeletonRows`.
- `loading.tsx` in `app/(portal)/` for dashboard, donors, donors/[id], donations, donations/[id], payments, projects, projects/[id], allocations, receipts, reports, admin/users, admin/audit, admin/import, admin/anomalies; the shared `app/(portal)/loading.tsx` remains as the fallback.
- Views changed: the eight grid views, `dashboard-overview.tsx`, `notification-bell.tsx`, `allocations-view.tsx`, the three detail views, `reports-view.tsx`, `app/(portal)/dashboard/page.tsx`.

### Verified
- Typecheck and lint pass; 203 portal tests pass, including new `front-end/src/components/skeletons.test.tsx` (12): a loading grid keeps its headers, hides stale rows and the "empty" message, and shows as many placeholder rows as the page it replaces; each placeholder is announced once by name; the page placeholders render.
- **Not verified in a browser.** The skeletons were not looked at on screen: no signed-in session was available, and the Playwright suite (which includes the accessibility scans) was not run because the owner's `npm run dev` was running. Spacing may need a visual pass. Run `npm run test:e2e` after stopping dev.

### Left as they are
- Buttons keep their spinner while an action runs, and the combobox keeps its small search spinner: those are actions in progress, not content loading.
- Forms that open in a sheet or dialog load their code on first open without a placeholder (`lib/lazy-on-open.tsx`).

## 2026-11-29 — Donor portal: Staff / Donor sign-in flip, donor accounts, Google sign-in, photos and videos per donation

**Implemented by Claude Code, at the owner's request. Rules confirmed by the owner before building:**
- an account is linked to a donor record **automatically by verified email**; if none matches, a new donor record is created and staff are notified;
- a donor sees media **shared for that donation and the photos of the projects it funds**;
- videos up to **100 MB**, stored as uploaded;
- donors may also **download their receipts**. Not included: payment history, completion reports, editing their own profile.

### What it does
- **Sign-in page.** `/login` has Staff / Donor tabs. Choosing Donor turns the form over (3D flip) and the page's two halves trade places, on one spring with a small overshoot. The address becomes `/login?as=donor` without loading a page. Both forms stay mounted; the one facing away is inert. With reduced motion the change is instant. Below the `lg` width only the form shows.
- **Registering.** `/donor/register` (name, email, password) always answers "check your inbox". The emailed link works once, for 24 hours. Following it asks for the registration password, then signs the donor in.
- **Google.** "Continue with Google" appears when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set. OAuth 2.0 code flow with PKCE, done on the server; Google's identity token is verified (signature, issuer, audience, nonce, `email_verified`).
- **Donor area** `/my`: figures (total given per currency, donations, projects supported) and a card per donation with amount, received, status, funded projects with progress, and a cover photo. `/my/donations/[id]`: summary, receipts to download, projects with progress, and a photo/video viewer (Previous / Next, arrow keys).
- **Staff.** The donation page has a card "Photos and videos for the donor": upload with a caption and a progress bar, preview, edit caption, remove. It says whether the donor has an account yet. Needs `donations:write`; `donors:read` can look.
- **Notification.** "Donor registered online" for super admin and admin when a registration created a new donor record.

### Security decisions
- **Separate accounts and sessions.** `app.donor_accounts` is not `app.users`: no role, no permission. Cookies `__Host-hope_dat`, `__Host-hope_drt`, `__Host-hope_dcsrf`; access token audience `hope-donor`. Every staff route refuses a donor session and every donor route refuses a staff session, also with the tokens swapped between cookies. Donor routes are not reachable inside an impersonation view.
- **Only their own records.** Every donor query starts from the signed-in donor's id; anything else is 404. Never returned: other donors, project budgets and funding totals, beneficiaries, staff names or notes. Voided receipts are not listed or downloadable.
- **Live check on every request.** Signing out, deactivating the account or removing the donor record ends access at once.
- **The link alone does not confirm an address.** Confirming asks for the registration password. Otherwise someone could register a stranger's address with their own password and wait for the stranger to click the link, which would link the account to that stranger's donations.
- **Google and unconfirmed accounts.** When Google proves an address that has an unconfirmed password account, that password is removed before the account is connected.
- **No account discovery.** Registration, "send again" and "forgot password" answer the same for any address and do their work after the response. An address with a confirmed account gets an email saying so; an unconfirmed one is replaced. "Email not confirmed" is only said after the correct password.
- **Same protections as staff sign-in:** rate limits (plus 10 registrations per hour per address and 3 per hour per email), lockout after 5 failures, breached-password check, refresh rotation with reuse detection, attack-payload inspection, security events, audit entries (`DONOR_*`).
- **Email at rest.** The account's email is stored encrypted with a blind index, like donor contacts.
- **Uploads.** Photos are checked by their bytes and re-encoded (metadata removed). Videos are checked by their first bytes (MP4 or WebM; QuickTime refused), size-checked, and moved out of quarantine by a server-side copy, never loaded into the API's memory. An upload made for one donation cannot be confirmed on another.
- **Two-step verification for donors: not required** (my default, not asked). Staff keep it. Say if donors should have it as an option.
- **Password reset links for donors last 5 minutes**, the same constant the owner chose for staff.

### Database
- Migration `0030_donor_portal.sql`, applied locally, schema re-introspected: `donor_accounts`, `donor_sessions`, `donor_email_tokens`, `donation_media`; notification kind `donor_registered`; audit labels. `donation_media` is audited by trigger; `donor_accounts` by named entries (it holds a password hash and changes at every sign-in).

### Files
- **Shared:** `packages/shared/src/donor-portal.ts`; constants for donor cookies, `DONOR_VERIFY_TTL_HOURS`, `VIDEO_MIME_TYPES`, `VIDEO_MAX_BYTES`.
- **API:**
  - `backend/src/modules/donor-portal/{repository,service,google,cookies,content,routes}.ts`;
  - `backend/src/modules/donation-media/{service,routes}.ts`;
  - `lib/tokens.ts` (donor token), `lib/storage.ts` (`size`, `head`, `copy`), `config/env.ts` (Google);
  - `middleware/authorize.ts` (`donorRoute()`), `middleware/csrf.ts` (donor CSRF cookie, exemptions), `middleware/rate-limit.ts` (`limitDonorRegistration`);
  - `modules/security/monitor.ts` and `app.ts` (donor sign-in paths), `modules/images/service.ts` (`encodeVariants` shared), `jobs/processors.ts`, `routes.ts`.
- **Portal:**
  - sign-in: `features/donor-auth/` (`auth-shell.tsx`, `login-switcher.tsx`, forms, `motion.ts`), `app/(auth)/layout.tsx`, `app/(auth)/login/page.tsx`, `app/(auth)/donor/*`;
  - donor area: `app/(donor)/my/*` (with `loading.tsx` skeletons and `not-found.tsx`), `features/donor-portal/components/*`;
  - staff: `features/donations/media.ts`, `features/donations/components/donation-media-card.tsx`;
  - plumbing: `proxy.ts` (`/my` needs a donor session, `/donor/*` is public), `lib/server/refresh-session.ts` (staff or donor), `app/bff/[...path]/route.ts` (donor refresh, Google callback allowed cross-site), `lib/csp.ts` (`media-src`), `lib/donor-auth.ts`, `lib/donor-client.ts`, `lib/donor-routes.ts`, `components/brand.tsx` (label), `components/ui/dialog.tsx` (size `xl`), `components/ui/status-badge.tsx` (`ToneBadge`).
- **Config and docs:** `.env.example`, `docker-compose.prod.yml` (Google variables; validates), README (new section), `01-frontend.md`, `02-backend.md`, `03-database.md`, `04-build-plan.md`, `deployment-vps.md`. PDFs not rebuilt.

### Verified
- Typecheck and lint pass in all three workspaces.
- **308 API tests** (25 new in `backend/test/integration/donor-portal.test.ts`): confirmation needs link and password; linking to an existing donor; new donor record and staff notification; same answer for new and taken addresses; taking over an unconfirmed address; validation and registration limits; separate cookies, rotation, sign-out, reuse detection, lockout, password reset; staff and donor sessions refused by each other; a donor sees only their own donations; no budgets or other donors in the answer; receipt download only for the owner and never when voided; access ends when the donor record is removed; photo and video upload, rejected files, size limits, permissions, cross-donation confirm; Google identities (new, existing address, unconfirmed password removed, confirmed password kept). `rbac.test.ts` lists the new public routes and asserts donor routes only read.
- **214 portal tests** (11 new in `features/donor-auth/donor-auth.test.tsx`): the switch, inert hidden side, address change, Google button, error messages, small rules, `media-src`.
- **In a real browser** against the running dev servers: `/login` renders; clicking Donor moved the dark panel from the left edge to the right and back (sampled every frame: 838 px to 0 with a 17 px overshoot, settled in about 1 s), the card turned 180° to 0 with a small overshoot, the address changed without a load, the hidden side was inert, no console errors. `/donor/register` answers 200; `/my` without a session redirects to `/login?as=donor`.
- **Against the local storage server** with throwaway probe files (removed afterwards): size, first-bytes read, server-side copy, and a signed GET with a Range header (video seeking) all work.

### Not verified, or not done
- **The donor area (`/my`) and the staff upload card were not seen in a browser with a signed-in session.** I did not create a test donor in the development database, because donor records and audit entries cannot be removed afterwards. New browser test `front-end/e2e/06-donor-portal.spec.ts` (4 tests, with accessibility scans) covers it against the disposable stack; `backend/scripts/e2e-api.ts` seeds a confirmed donor for it. It has not been run: the owner's `npm run dev` is running, and the owner will run the suite at the end of today.
- **Google sign-in has not been exercised against Google**: there are no credentials. The exchange with Google is replaceable in tests, but the HTTP start/callback pair with a real client is untested. `GET /auth/config` reports `google: false` locally.
- **Real donors cannot register by email until live email exists** (build plan M9). Locally the confirmation email is in Mailpit, http://localhost:8025.
- iPhone videos are usually QuickTime (`.mov`) and are refused; they must be exported as MP4 first. Videos are not transcoded and have no poster image.
- No staff screen yet for donor accounts (see who has one, deactivate one, re-link). Deactivating is a database update: `UPDATE app.donor_accounts SET is_active = false WHERE …`.
- Project managers cannot share media on a donation (`donations:write` is admin and finance). They can still add project photos, which donors of that project see.
- The donor area is not load-tested.

## 2026-11-29 — Google sign-in switched on locally; a signed-in donor skips the sign-in page

**By Claude Code.**

- **Google sign-in works.** The owner added `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` to `.env` and created a donor account through Google on the local stack. `GET /v1/donor-portal/auth/config` now answers `{"google":true}`. This is the first run of the flow against Google.
- **Gap the owner noticed:** after closing the tab, opening the donor sign-in page showed the form again, although the session was still valid (it lives in cookies for up to 7 days, not in the tab).
- **Fix:**
  - `front-end/src/app/(auth)/login/page.tsx`: on `/login?as=donor`, a donor whose session the API confirms is sent straight to `/my`. The check asks the API, so a dead session shows the form and cannot cause a redirect loop.
  - `front-end/src/proxy.ts`: on that page, when only the 15-minute access cookie has lapsed, the session is renewed first (as the staff sign-in page already does), so the redirect also works after a longer break.
- **Unchanged, for the owner to decide:** a donor session ends after 12 hours without use and 7 days at most, the same as staff. After that, "Continue with Google" is one click plus Google's account chooser.
- Verified: typecheck, lint, 214 portal tests; `/login?as=donor` without a session still shows the form. The redirect itself was not exercised by me (it needs the owner's signed-in browser).

## 2026-11-29 — Donors stay signed in for 30 days

**Changed by Claude Code. The owner asked for the recommended setting; this was my recommendation.**

- **Before:** a donor session ended after 12 hours without use and after 7 days at most, copied from staff sign-in.
- **Now:** 30 days from signing in, with no shorter "unused" limit. `backend/src/modules/donor-portal/service.ts`: `DONOR_REFRESH_TTL_DAYS = 30`, and the idle limit equals it. The cookies' lifetime follows the same constant.
- **Why it is acceptable for donors and not for staff:** donors visit rarely and can only read their own donations and download their own receipts; staff can change money records.
- **Unchanged:**
  - Staff sessions: 7 days, 12 hours unused, two-step verification.
  - The 30 days are counted from sign-in and are not extended by visiting.
  - Signing out, a password reset, deactivating the account, removing the donor record, or a reused refresh token still end a donor session at once.
  - Google still shows its account chooser at each sign-in (`prompt=select_account`). Kept on purpose: on a shared computer the next person is not signed in silently as whoever used Google last. With 30-day sessions a donor meets it about once a month.
- Sessions that already exist keep the 7-day end date they were given; the new length applies from the next sign-in.
- Test: "keeps a donor signed in for 30 days, also after days without a visit, and never longer" in `backend/test/integration/donor-portal.test.ts` (all 25 tests in that file pass). Typecheck and lint pass.
- README "Donor portal" section updated. The API reloads on save; no restart needed for `npm run dev`.

## 2026-11-29 — New donation form warns about a donor's unpaid earlier donations

**Implemented by Claude Code. The owner chose "warn and offer payment" over warn only, block until settled, and split one amount.**

### Why
- A donation that is partly paid stays open until payments complete it. The New donation form said nothing about it, so money meant for that donation could be entered as a second donation: the donor's pledges would be overstated and the first donation would stay "Partial" for ever.

### Behaviour
- When the chosen donor has donations that are not fully paid, the form shows a warning: "<name> still owes PKR 60,000.00 on an earlier donation", with up to three of them listed (amount left of the total, date, purpose, status) and "and N more" beyond that. Totals are per currency, never added across currencies.
- Each listed donation has **Record payment**: the New donation form closes and the payment form opens for that donation. Nothing typed in the donation form is saved. The button is shown only to people who may record payments (`payments:write`); others are told to use Payments.
- A genuinely new gift goes ahead exactly as before: nothing is blocked and no money is moved automatically.
- The Review step has a row "Still owed on earlier donations", as a last check before saving.
- The warning appears on the Donor step, and on the Donation step when the form is opened from a donor's page (where it starts on that step).
- If the unpaid donations cannot be loaded, the form works as before, without the warning.

### Files
- New `front-end/src/features/donations/components/outstanding-notice.tsx` (`OutstandingNotice`, `outstandingTotals`, `outstandingSummary`).
- `front-end/src/features/donations/components/new-donation-sheet.tsx`: uses the existing `useOutstandingDonations` hook and hosts the payment dialog for the hand-over.
- No API or database change. The list is the donor's first 100 donations, filtered to pending and partially paid (the existing `fetchOutstandingDonations`).

### Verified
- Typecheck and lint pass; 219 portal tests pass, including new `outstanding-notice.test.tsx` (5): totals per currency, nothing shown when nothing is owed, the hand-over to the payment form, the read-only wording, and the "first three and N more" list.
- Not seen in a browser with a signed-in session. The hand-over from the sheet to the payment dialog is covered only by reading the code, not by a test.

## 2026-11-29 — Projects: a status needs allocated donations; completing below the estimate needs a reason

**Implemented by Claude Code. Rules chosen by the owner:** a reason is required to complete below the estimated cost; all three stages are checked; allocated amounts count, with unpaid pledges flagged; an estimated cost is required for Funded and Completed.

### Before
- Any project could be set to any status at any time, including straight to Completed with nothing allocated. "Funded" was a label, not checked against the money.

### Rules now (when the status changes)
| Moving to | Needs |
|---|---|
| Planned, Cancelled | nothing |
| In progress | at least one donation allocated |
| Funded | an estimated cost, and allocations that reach it |
| Completed | an estimated cost and at least one allocation; if the allocations are less than the estimate, a written reason (10 to 1,000 characters) |

- A new project is created as Planned or Cancelled: nothing can be allocated to it before it exists.
- The reason is kept on the project (`projects.completion_note`) and in an audit entry `PROJECT_COMPLETED_UNDERFUNDED` with the estimated cost, the allocated amount and the shortfall at that moment. Reopening the project, or completing it fully funded, clears the note.
- The checks run only when the status changes. Editing other fields of a project is never held up.
- **Unpaid pledges are flagged, not blocked.** Allocations are made from a donation's pledged amount. The project page now shows how much of the allocated money has actually been received (each allocation counted in the proportion its donation has been paid), and a warning on a completed project when part of it is still unpaid.

### Database
- Migration `0031_project_completion_note.sql`, applied locally, schema re-introspected: one new column `projects.completion_note`, and one audit label.

### Code
- **Shared:** new `packages/shared/src/project-rules.ts` (`checkProjectStatus`, exact comparison of money strings, no floating point). One definition for the API and the portal. `projectUpdateSchema` gains `completionReason`; `Project.completionNote`, `ProjectDetail.allocatedReceived`.
- **API:** `backend/src/modules/projects/service.ts` (checks, audit entry, create restricted to Planned/Cancelled), `repository.ts` (`allocatedTotal`, `allocatedReceived`, the new column).
- **Portal:**
  - Board (`project-board.tsx`): a move that would be refused is explained in a toast, and the card does not jump. Moving to Completed below the estimate opens `completion-reason-dialog.tsx`.
  - Form (`project-form-sheet.tsx`): a new project only offers Planned and Cancelled. When editing, the reason for a refusal is shown under Status or Estimated cost before saving, and a reason field appears when completing below the estimate.
  - Project page (`project-detail-view.tsx`): "received from donors" line, unpaid-pledge warning, and the completion reason.

### Tests
- New: `packages/shared/src/project-rules.test.ts` (5), `front-end/.../completion-reason-dialog.test.tsx` (3), and "checks before a project moves on" in `backend/test/integration/projects.test.ts` (6), plus "a new project starts as planned".
- 13 existing API tests created or completed projects without funds. They now fund the project first, through new helpers `fundProject()` and `completedProject()` in `backend/test/helpers.ts`. One test was replaced: "a project created as completed…" is no longer possible by design.
- Verified: typecheck and lint in all workspaces; 315 API, 222 portal and 32 shared tests pass.

### Not covered, and things to know
- Not seen in a signed-in browser; the board's drag path and the form's new fields have no browser test.
- **Existing projects are not re-checked.** A project that is already Funded, In progress or Completed without funds stays as it is until its status is changed again. Nothing was changed in the data.
- **Later changes are not re-checked either:** lowering an allocation or raising the estimated cost after a project is Funded or Completed leaves it in that status. The funding bar and the gap still show the truth.
- A Cancelled project can be created directly, and any project can be moved back to Planned.
- The donor portal shows project status and progress to donors, so a wrongly completed project was also visible to them; these checks reduce that risk.

## 2026-11-29 — Fix: an expired donor reset link still showed the password form

**Fixed by Claude Code. The same defect, and the same fix, as the staff reset page on 2026-11-26.**

- **What the owner saw.** A donor's password-reset link, meant to expire after 5 minutes, still opened the "choose a new password" page hours later.
- **What was and was not wrong.** The server did enforce the 5 minutes: a reset sent with an expired link was refused, and a test now pins that. But the page showed the form for any link and only said "expired" after the donor had typed a password and pressed the button, so an expired link looked usable. No password could be changed with an expired link.
- **API.** New public endpoint `POST /v1/donor-portal/auth/check-link {token, purpose}` (`purpose`: `reset` or `verify`):
  - answers `{ expiresAt }` while the link is usable; read-only, it does not use the link up;
  - answers the same 422 for unknown, used, expired and inactive-account links, and for a link of the other purpose;
  - rate limited like the reset, CSRF-exempt like the other pre-session endpoints, its `token` field is probe-inspected.
  - `service.checkLink()`, `repository.findUsableEmailTokenExpiry()`; the route-access test lists the new public route.
- **Portal** (`front-end/src/features/donor-auth/components/donor-account-forms.tsx`, hook `useEmailLink`):
  - `/donor/reset-password`: "Checking your link…", then either the form with a countdown ("works for another 4:59") or "This link has expired or was already used" with "Request a new link". The form is replaced the moment the countdown ends. A finished reset is never turned into "expired".
  - `/donor/verify` (the 24-hour confirmation link) got the same treatment, with the time shown as "23 h 12 min".
  - If the check itself fails (offline, rate limited) the form is shown without a countdown and the server decides when it is sent.
- **Tests:**
  - API, `donor-portal.test.ts` (2 new, 1 extended): the check answers 5 minutes for a reset link and 24 hours for a confirmation link, does not use the link up, refuses the other purpose and unknown tokens, and refuses once the time is over; an expired reset link changes nothing (the old password still works).
  - Portal, new `donor-account-forms.test.tsx` (6): expired at once, countdown then expired, success kept after expiry, check failure, the confirm page, time formatting.
- **Verified:** typecheck and lint pass; 317 API and 228 portal tests pass; the running local API answers 422 for an unknown link at the new endpoint. Not seen in a browser with a real emailed link.
- **Refresh the page to get the fix.** A reset page that was already open before this change keeps the old behaviour until reloaded.

## 2026-11-29 — Admin → Lookups, and the donation form rebuilt on the club's tracking sheet

**Implemented by Claude Code, at the owner's request.** Source: `Downloads/WhatsApp_Numbers_Updated_23_Nov_2026.xlsx`, sheet "Sheet1" (206 donation rows, 1–14 Sep 2026). The file was read only; nothing from it was imported and no personal data from it is stored in the repository.

### Decisions by the owner
- **Projects lookup:** a list of approved project names. The project form picks its Title from it; donations do not pick from it directly.
- **The sheet's unnamed code column** (DN-02, WD-01…): an optional free-text "Reference code".
- **Record No:** automatic, continuing the sheet's numbering.
- **Lookups:** Projects, Paid Via (with bank details), Project Type, and Source.

### Decisions I made (not asked)
- **The donation form's Project field** lists the existing open projects and allocates the whole donation to the chosen one, in the same transaction. That is what the sheet's Project column records (one project per donation). It is optional; splitting a donation is still done on the Allocations screen. It needs `allocations:write` as well as `donations:write`.
- **Representative** is the person signed in, shown from the existing "created by". A super admin's name stays hidden from everyone else, as elsewhere.
- **Via HopeClub number** is a plain optional text field (the owner did not choose it as a lookup).
- **"Outstanding Amount"** is worked out by the system (amount minus paid). In the sheet that column only ever held remarks ("south", "badin", "2x"); those belong in **Notes**.
- **Receipt Status** is derived: the donation shows its receipt number once one is issued.
- **Payment mode** has three choices in the form: Full payment, Installment, and "No payment yet" (a pledge, which the sheet has no word for).
- **Gender** has the sheet's two values, Female and Male.
- **Who manages lookups:** `users:manage` (administrators), no new permission.
- **Title and Type are enforced in the form only.** The project form offers only lookup values, but the API still accepts any text for them, so existing projects, tests and a future import keep working. A project saved before the lists existed keeps its own wording as an extra option when edited.

### What was built
- **Admin → Lookups** (`/admin/lookups`, sidebar under Admin): four tabs in the owner's order plus Source. Add, rename, reorder (up / down) and switch off. Nothing is deleted: records that use an entry keep it, and a switched-off entry is no longer offered. Paid Via entries carry bank or provider, account title, account number or IBAN, and other details. Changes reach every form at once.
- **Seeded from the sheet:** project names Water, Gaza, Itaam, General, Raashan; project type Water Bottles; Paid Via HC UBL, JazzCash, Easypaisa (next to the six existing methods, which an administrator can switch off); seven sources (WhatsApp / Website × Direct / Instagram / Facebook, and Regular donor).
- **New donation form** (same four steps):
  - Donor: now shows gender; the donor form has a Gender field.
  - Donation: Date, Amount, Currency, Project, Source, Via HopeClub number, Beneficiary name, Reference code, Purpose, Notes, Campaign.
  - Payment: Payment mode, then Amount (locked to the whole donation for Full payment), Date of payment, Paid via, Transaction ID, and the outstanding amount worked out live.
  - Review: every field, with "Record No: given when saved". The success message says the number.
- **Donations list:** Record No (first column, links to the donation), Project, Paid via, and the receipt number under the status. New filters: Record No (looked up across all dates) and Source.
- **Donation page:** a details grid with every sheet field, including Representative and Receipt.
- **Project form:** Title and Type are dropdowns fed by the lookups.
- **Exports:** the donations export gains Record No, Project, Payment mode, Beneficiary name, Source, Reference code, Via HopeClub number, Receipt, Representative and Notes.

### Database
- `0032_lookups_and_donation_sheet.sql`: tables `project_names`, `project_types`, `donation_sources`; bank columns on `payment_methods`; `donations.record_no` (sequence `donation_record_no_seq` starting at **14477**, the sheet ends at 14476), `beneficiary_name`, `notes`, `payment_mode`, `source_code`, `reference_code`, `received_via`; `donors.gender`; status kinds `gender` and `payment_mode`; audit labels.
- `0033`, `0034`: concurrent indexes (unique Record No; source).
- Applied locally, schema re-introspected. Existing local donations were given the next Record Nos by the migration.

### Code
- **Shared:** `admin-lookups.ts` (lists, schemas, `lookupCodeFrom`), new fields in `donations.ts`, `donors.ts`, `lookups.ts`, constants `PAYMENT_MODES`, `GENDERS`.
- **API:** new `backend/src/modules/lookups/admin.ts` (table names come from a fixed map, never from the request; named audit entries `LOOKUP_ADDED` / `LOOKUP_CHANGED` that never contain an account number); `lookups/catalog.ts` and `routes.ts` serve the new lists; `donations/{repository,service,controller}.ts`; `donors/{repository,service}.ts`; `exports/service.ts`.
- **Portal:** `features/lookups/` (API and `lookups-view.tsx`), `app/(portal)/admin/lookups/`, `components/shell/nav.ts`, `lookups-context.tsx`, `new-donation-sheet.tsx` (rewritten), `donations-view.tsx`, `donation-detail-view.tsx`, `donor-form-sheet.tsx`, `project-form-sheet.tsx`, `features/donations/{api,search-params}.ts`.

### Tests
- New: `backend/test/integration/sheet-lookups.test.ts` (11), `packages/shared/src/admin-lookups.test.ts` (6), `front-end/.../lookups-view.test.tsx` (5).
- Updated: the export-columns test and the lookups test (new columns and lists).
- Browser tests updated but **not run**: `02-workflow.spec.ts` (an administrator adds a project name and type in Admin → Lookups; the project form picks them; the donation form's Installment choice), `03-screens.spec.ts` (accessibility scan of `/admin/lookups`).
- Verified: typecheck and lint in all workspaces; 328 API, 233 portal and 38 shared tests pass. The running dev servers start cleanly with the changes (`/admin/lookups` redirects to sign-in without a session, the API route answers 401).

### Not done, and things to know
- **Nothing was seen in a signed-in browser.** The new donation form in particular has no unit test; it is covered only by the updated browser test, which has not been run.
- **The sheet's 206 rows were not imported.** The spreadsheet import still expects its own column layout, not this sheet's. Importing them is a separate piece of work, and the sheet's "Date of Payment" column needs a decision first: it mixes two date formats and many values look like day and month swapped.
- **Record Nos for the sheet's rows (14271–14476) are reserved by starting the sequence after them**, so an import can keep the original numbers.
- **The existing six payment methods** (Bank transfer, Card, Cash, Cheque, Online gateway, Other) are still offered next to the three accounts from the sheet. Switch off the ones not wanted in Admin → Lookups → Paid Via.
- **Renaming a project name or type in the lookup does not rename projects already created with it**: a project keeps the text it was saved with.
- **Bank details are visible to administrators only** (the management screen). Staff recording a payment see the entry's name.
- A source or Paid Via entry that is switched off stays on the records that used it.

## 2026-11-29 — Decisions: sidebar order kept; real email deferred to before deployment

**Recorded by Claude Code from the owner's answers. No code changed.**

- **Sidebar order stays** Donors → Donations → Payments → Projects → Allocations → Receipts. The owner asked whether Projects should come before Donations, since a donation can now name a project. Kept as is: donations are recorded daily and projects rarely, the donation form already lists the projects, and the Project field is optional.
- **Recovery and confirmation emails are not sent through the Google sign-in credentials.** Those credentials only identify a donor; they cannot send mail. Agreed plan: before deployment, either a Gmail app password in `SMTP_URL` (pilot) or a transactional provider on the club's domain (build plan M9). Until then mail goes to Mailpit locally.
- `hope-erp/CLAUDE.md`: the "as built" table now says migrations `0001`–`0034`.
- **Next, at the owner's request:** logic tests of the business rules, a load test, a security test of sign-in, dashboards, data and API, then a dated PDF report.

## 2026-11-29 — Logic, load and security test; four cross-module rules; test report (PDF) and test guide

**Done by Claude Code at the owner's request.** Full write-up: `hope-erp/docs/test-report-2026-11-29.md` → `HOPE-ERP_7_Test_Report_2026-11-29.pdf` (repository root). How to repeat it: `opus_test_guide.md` (repository root), written at the owner's request for another model or engineer.

### Logic test: rules decided by the owner
A probe ran about 45 cross-module cases through the API. Four gaps were put to the owner, who chose the recommended answer each time:
1. **A payment cannot be reversed while the donation's receipt is active** (409, names the receipt; void first). Before: receipt for 400 stayed valid with 0 paid.
2. **A Funded or Completed project keeps its money:** lowering an allocation below the project's estimated cost is refused (422 `project-needs-funds`). Before: a completed project could be emptied to 0.01. This closes the earlier open offer "re-check project status when allocations change".
3. **Payment mode must agree with the payment:** `full` = first payment equals the donation, `installment` = smaller, a pledge has none; `PATCH` to `full` needs a paid donation.
4. **A Transaction ID is free again once its payment is reversed** (migrations `0035`, `0036`: index `payments_txref_active_uq` replaces `payments_txref_uq`).

### Fixed without asking (the screens already applied these)
- A payment dated in the future is refused by the API (one day of slack for time zones).
- A switched-off Paid Via entry takes no new payments.
- A NUL character in any request (`?search=%00`) returned 500; now 422 on every route (`middleware/validate.ts`). Found by the security sweep.
- **Sidebar footer unreadable at 720 px height** after the Lookups link was added (it slid out of the navy panel). The links now scroll inside the panel.
- **Unselected tabs** on the sign-in card and in Admin → Lookups were 4.4:1 on the muted strip; now `text-fg/75`.

### Left as is (listed in the report, section 3.4)
Cancelled projects keep allocations (minimum 0.01); a completed project can be moved back or cancelled; raising a Funded project's estimate leaves it Funded; a donor can be removed with unpaid donations; future donation dates; a receipt is not updated by later payments.

### Results
- **Tests:** API 372 (was 328; `logic-rules.test.ts` 20, `security-sweep.test.ts` 24), portal 233, shared 38; typecheck and lint clean.
- **Browser tests:** 26. Four runs were needed: they had not been run since 26 Nov. Last full run 25 passed; the 26th (keyboard shortcuts) was a timing fault in the test and passes after its fix, run on its own. **A clean full run of all 26 in one go was not repeated after that last fix.**
- **API load, 1,000 users:** 75,185 requests, 0 failures; p95 page data 7.7 ms, reads 12.7 ms, saves 26.9 ms; 40 live streams, none refused.
- **Portal load, 1,000 users (512 MB heap cap):** 24,186 pages, 0 failures; median 139 ms, p95 378 ms (target 500), p99 534 ms. **About 2.5–3 times slower than on 26 Nov** (42 / 148 / 284 ms). Cause not isolated: the dev server was running on the same laptop this time; the donation list has more per-row columns; routes stream a skeleton first. To do: repeat with `npm run dev` stopped.
- **Security:** nothing got through without a session, across roles, with forged tokens, injection or cross-site requests. `npm audit`: 0 vulnerabilities. Still open: L5 and I1 from the audit of 26 Nov.

### How the tests were run beside the dev server
- Browser tests: `NEXT_DIST_DIR=.next/e2e npx playwright test` in `front-end/` (own build folder, ports 8190 / 3190). `next-env.d.ts` is rewritten by this and was put back each time.
- `e2e/helpers.ts`: new `loginField()` (the sign-in card has two sides with the same field names).
- `scripts/build-docs-pdf.mjs`: the test report is a third document.

### Files
- API: `payments/service.ts`, `receipts/repository.ts`, `donations/service.ts`, `allocations/service.ts`, `middleware/validate.ts`, `lib/problem.ts`, `imports/service.ts`; migrations `0035`, `0036` (applied locally, schema re-introspected).
- Portal: `components/shell/sidebar.tsx`, `features/donor-auth/components/login-switcher.tsx`, `features/lookups/components/lookups-view.tsx`.
- Tests: `backend/test/integration/{logic-rules,security-sweep}.test.ts` (new), `allocations.test.ts`, `sheet-lookups.test.ts`; `front-end/e2e/{helpers,01-auth.spec,02-workflow.spec,03-screens.spec}.ts`.
- Docs: `02-backend.md`, `03-database.md`, `04-build-plan.md`, `hope-erp/CLAUDE.md`, the report, `opus_test_guide.md`.

### Not tested
Production infrastructure (Caddy, TLS, Valkey), real email, Google sign-in against Google, storage under load, an independent penetration test. Staff should be told about rules 1 and 2: they change what finance can do.
## 2026-11-29 — Client overview document (PDF)

**Written by Claude Code at the owner's request: a PDF for presenting the system to a client, covering functionality (not the backend or database internals) plus the load and security testing.**

- New source `hope-erp/docs/client-overview.md` → `HOPE-ERP_8_Client_Overview.pdf` (8 pages), added to `scripts/build-docs-pdf.mjs`. Regenerate with `npm run docs:pdf` (this also regenerates documents 5–7 from their unchanged sources).
- Contents: roles, staff portal screens, donor portal, the money rules, security features, load test results (26 and 29 November), security testing (source-code audit and the 24 attack checks), overall test results, steps before go-live.
- Every figure is taken from `load-test-report.md`, `security-audit-report.md` and `test-report-2026-11-29.md`; nothing new was measured.
- **Wording to know:** the security testing is described as done by the development team, and section 8.3 states that an independent penetration test has not been carried out. The slower 29 November portal figures are included, with the planned re-test on the production server.
- No code changed; no tests were run.

## 2026-11-30 — Announcements to donors; one donor account per mailbox (password and Google)

**Implemented by Claude Code, at the owner's request:** super admins and administrators can broadcast an announcement to all donors, who see it when they sign in and in a notification bell; and a donor who can sign in two ways (Google, or their own email and password) must never end up with two accounts for one email, with the other loopholes in that sign-in closed.

### Announcements

**Decisions I made (not asked; say if any should differ)**
- **Who:** a new permission `announcements:manage`, granted to the super admin and administrator roles. Like every permission it is data, so another role can be given it with one row.
- **No drafts:** an announcement is published when it is saved.
- **Plain text only**, 3–120 characters of title and up to 4,000 of message. Line breaks are kept; nothing typed is ever shown as HTML.
- **Optional "Show until" date** (the last day it is shown, Pakistan time). Without one it stays until withdrawn.
- **Withdrawn, never deleted.** The API's database role has no DELETE on the table; every version is in the audit log through the row trigger.
- **Everyone with a portal account receives it**, including donors who sign up while it is still shown. There is no targeting by donor, project or campaign.
- **Editing does not reset read marks.** For news that changed, withdraw and publish again.
- **Donors never see the writer.** Staff see it, except that a super admin's name is hidden from everyone else, as elsewhere.

**Staff: Admin → Announcements** (`/admin/announcements`, sidebar under Admin, shortcut `g m`)
- List, newest first: title and the start of the message, state (Shown to donors / Ended / Withdrawn), when and by whom it was published, the last day, and **Read by** (donors who marked it read). The header says how many donor accounts can sign in today.
- **New announcement**, **Edit**, and **Withdraw** (asks to confirm; cannot be undone). Hidden in a read-only view of someone's portal.

**Donors**
- **Home page (`/my`):** unread announcements are shown in full under the greeting, newest first, three at most, each with **Got it**. This is what a donor sees on signing in.
- **Bell in the donor header**, on every donor page: a count of unread announcements, the list of everything shown at the moment, **Mark as read** per item and **Mark all as read**.
- A mark is saved at once and survives signing out. If the page was open longer than the 15-minute access cookie, the session is renewed once and the mark saved.
- Not live: a donor sees a new announcement on the next page they open, not while a page is already open.

**API** (`backend/src/modules/announcements/{service,routes}.ts`)
- Staff, permission `announcements:manage`: `GET /v1/announcements`, `POST /v1/announcements`, `PATCH /v1/announcements/:id`, `POST /v1/announcements/:id/withdraw`.
- Donors: `GET /v1/donor-portal/announcements`, `POST /v1/donor-portal/announcements/:id/read`, `POST /v1/donor-portal/announcements/read-all`. These two POSTs are the first writes a donor session can make; they change only that donor's own read marks and need the donor CSRF token.

### Donor sign-in: what was wrong, and what it does now

The database already refused two accounts with the same address **as typed** (`email_hash` unique). These gaps remained:

| # | Gap | Now |
|---|---|---|
| 1 | **Two accounts for one Gmail inbox.** `ali.khan@gmail.com`, `alikhan@gmail.com`, `alikhan+hope@gmail.com` and `…@googlemail.com` are one mailbox, but were four addresses to the system. Registering with a password under one spelling and then using Google (which reports the address as Google holds it) made a second account and a second donor record. | Accounts are found and unique by **mailbox** (`donor_accounts.mailbox_hash`, unique index). Any spelling signs in to the one account. Other providers: only case and spaces are ignored, because their rules differ. |
| 2 | **Google was trusted for addresses Google does not run.** A Google account can be opened with any address (company, Yahoo…). Google confirms it once and keeps reporting it as verified after the address has passed to someone else. Such an identity could open the donor record of that address. | Google sign-in is accepted only for Gmail addresses and Google Workspace accounts. Anything else is refused with "create an account with that email and a password" and an audit entry. An identity already attached to an account keeps working. |
| 3 | **An unconfirmed account's name survived a takeover.** Anyone can type someone else's address and a name when registering. When the real owner later used Google, or "Forgot password", the account became confirmed with the stranger's name, and a new donor record was created under it. | Google sign-in replaces the name with Google's and ends the stranger's emailed links. "Forgot password" issues no reset link for an unconfirmed account (the email points to registration, which replaces it whole), and a reset link no longer confirms an address. |
| 4 | **A second Google identity silently replaced the first** on an account, leaving the old password and sessions working. | The identity is replaced, the password removed and every session ended, with an audit entry `DONOR_GOOGLE_REPLACED`. |
| 5 | **A deactivated account was changed by a Google sign-in** before being refused, and registering its address again sent a confirmation email for an account that can never be used. | Left untouched and refused; registering again does nothing. |
| 6 | **A donor who signed up with Google and then tried "Create an account"** got an email that only said "sign in". | The email says the account was created with Google, and that "Forgot your password?" sets a password for it. One account, both ways in. |
| 7 | Registration limits were counted per address as typed, so Gmail spellings got a fresh allowance each. | Counted per mailbox. |

Unchanged, checked and found sound: a confirmed password account that later uses Google keeps its password and gains Google; a confirmed account is never replaced by a new registration; the confirmation link still needs the registration password; one answer for known and unknown addresses.

### Database
- `0037_announcements.sql`: `announcements`, `announcement_reads`, permission `announcements:manage`, audit label.
- `0038_donor_account_mailbox.sql` (column and audit labels), `0039` (concurrent unique index), `0040` (NOT NULL; refuses to run until the backfill is done).
- New script `npm run db:backfill-donor-mailboxes` (`backend/scripts/backfill-donor-mailboxes.ts`): fills the hash for existing accounts, and lists, without changing them, accounts that share a mailbox.
- **Applied to the local ERP:** migrate (stopped at 0040 as designed), backfill (3 accounts filled, no clashes), migrate again. Schema re-introspected.

### Files
- **Shared:** `packages/shared/src/announcements.ts` (new); `constants.ts` (`announcements:manage`, announcement limits, `ORG_TIME_ZONE`).
- **API:** `modules/announcements/` (new); `modules/donor-portal/{service,repository,routes,google}.ts`; `modules/donors/contacts.ts` (`canonicalEmail`, `mailboxLookup`, `isGmailAddress`); `routes.ts`; `db/tables.ts`; `scripts/e2e-api.ts`.
- **Portal:** `features/announcements/` (new: `api.ts`, `components/announcements-view.tsx`); `app/(portal)/admin/announcements/{page,loading}.tsx`; `components/shell/nav.ts`; `features/donor-portal/api.ts` and `components/donor-announcements.tsx` (new); `features/donor-portal/components/donor-shell.tsx`; `app/(donor)/my/{layout,page}.tsx`; `lib/donor-auth.ts`; `features/donor-auth/components/login-switcher.tsx` (message for a refused Google address).
- **Docs:** README (two sections), `01-frontend.md`, `02-backend.md`, `03-database.md`, `04-build-plan.md`, `hope-erp/CLAUDE.md`.

### Verified
- Typecheck and lint pass in all three workspaces.
- **389 API tests** (was 372). New `backend/test/integration/announcements.test.ts` (9): who may write; validation; the writer and the hidden super admin name; every donor sees a live announcement and marks it read with their own CSRF token; a later sign-up still sees it; mark all; withdrawn and expired announcements disappear for donors and stay for staff; no delete, by API or by database role; editing keeps read marks; refused inside a view of a role without the permission. In `donor-portal.test.ts` (8 new, 1 extended): Gmail spellings give one account by password and by Google; Google first, password later, one account; the unique index refuses a second account for a mailbox; Google refused for an address it does not run; identity replacement ends the password and sessions; a deactivated account stays closed; a reset cannot confirm an unconfirmed address. `rbac.test.ts`: the new permission in the matrix and the two donor writes in the route list.
- **247 portal tests** (was 233): new `announcements-view.test.tsx` (5) and `donor-announcements.test.tsx` (9, including that typed markup is shown as text). 38 shared tests.
- The running dev servers loaded the change: the API answers on the new routes and `/login?as=donor&error=google-address` shows the new message.

### Not verified, and things to know
- **Nothing was seen in a signed-in browser**, neither Admin → Announcements nor the donor bell and home-page banner. The browser tests were written but **not run**: `e2e/06-donor-portal.spec.ts` gained a test (an administrator publishes, the donor sees it, marks it read, staff see the count and withdraw), and `e2e/03-screens.spec.ts` scans `/admin/announcements`. Running the suite beside the dev server was not permitted in this session. Run them with the commands in `opus_test_guide.md` §"browser tests".
- **Google sign-in was not exercised against Google** after the change. The owner's local Google account should sign in as before if it is a Gmail address.
- **Announcements are not emailed** and do not reach donors without a portal account. Emailing needs live email (build plan M9).
- **Donor records are still matched by the address exactly as staff typed it.** If staff recorded `ali.khan@gmail.com` and the donor's Google account is `alikhan@gmail.com`, the account is not linked to that record: a new donor record is created and staff get the "Donor registered online" notification. Closing this needs the same mailbox hash on `donors`, with a decision on existing duplicates.
- **A donor whose Google account uses a non-Gmail, non-Workspace address** can no longer use Google and must register with a password. Any such account created before today keeps working.
- **When staff change a donor record's email**, the donor's sign-in address does not change. Someone registering with the record's new address is not given that record (it already has an account) and cannot sign in until staff sort it out. There is still no staff screen for donor accounts.
- Production has no donor accounts yet, so migrations `0038`–`0040` run straight through there. The backfill script is not in the `migrate` container image.

## 2026-11-30 — "Forgot password" no longer reads as if a link was sent to an unregistered address

**Changed by Claude Code. The owner reported being able to send a recovery link to an email with no account, and chose "keep hidden, clearer wording" over telling the visitor that the address has no account.**

- **What was and was not wrong.** No link is emailed to an address without an account (staff: `auth/service.ts` `forgotPassword`; donors: `donor-portal/service.ts` `forgotPassword`; both return before creating a link). But both forms answered "Check your inbox", and the donor form added "Sent to <address>", for every address. That looked like a link had been sent.
- **Why the answer stays the same for every address.** Saying "no account uses this email" would let anyone test which emails are registered: who is a donor of the club, and which staff addresses exist, including the hidden super admin. The owner kept this protection.
- **New wording, both forms** (title "Request received", info tone instead of the green success):
  - Donor (`front-end/src/features/donor-auth/components/donor-account-forms.tsx`): "If <address> has a donor account, we have emailed it a reset link… If no donor account uses this address, nothing was sent. No email after a few minutes? Check the spelling, or create a donor account" (link to `/donor/register`).
  - Staff (`front-end/src/features/auth/components/reset-password-forms.tsx`): the same, ending "…or ask an administrator."
- No API or database change.
- **Verified:** typecheck and lint pass; the donor-auth tests pass (18), including a new one in `donor-account-forms.test.tsx` for the donor message. The staff message has no test. Not seen in a browser.

## 2026-12-01 — Security assessment findings SEC-001 to SEC-009 rectified

**Implemented by Claude Code. The owner supplied `Cybersecurity_Assessment_Report.pdf` (1 Dec 2026, nine findings) and asked for the findings to be fixed and a rectification report produced: `rectification_2026-12-01.pdf` in the repository root.** The assessment's own files (`SECURITY_FINDINGS.*`, `SECURITY_REMEDIATION_PLAN.md`, `SECURITY_TEST_COVERAGE.csv`, `security-audit/`) were read and not changed.

### What changed, per finding

| Finding | Change |
|---|---|
| **SEC-001** first payment without `payments:write` | `donations/controller.ts`: a donation carrying a payment needs `payments:write` (403 before the transaction, nothing written). The permission is one constant, `PAYMENT_WRITE` in `payments/service.ts`, used by both paths. |
| **SEC-002** lockout keeps the owner out | No behaviour change. The recovery path already existed (an emailed reset link clears the lock for staff and donors) and is now tested. The lock rule itself is unchanged: **owner decision open** (see below). |
| **SEC-003** payment retries | Migrations `0041` (`payments.idempotency_key`) and `0042` (concurrent partial unique index `payments_idempotency_key_uq`). `POST /v1/donations/:id/payments` **requires `Idempotency-Key`** (UUID): a repeat returns the first payment with 200; the same key with a different payment, donation or person is 409 `idempotency-key-reused`. Portal: one key per opened payment form (`record-payment-dialog.tsx`, `use-payments.ts`, `payments/api.ts`). |
| **SEC-004** bound values in logs | New `lib/safe-error.ts`: a database error is logged from an allowlist (SQLSTATE, constraint, table, column, SQL fingerprint, stack frames), never its message, parameters or detail. Installed in `lib/logger.ts` and in pino-http (`middleware/request-context.ts`). `jobs/queue.ts`: a failed job is rethrown without bound values (BullMQ keeps the failure text 7 days). |
| **SEC-005** manual block vs allowlist | `security/monitor.ts`: separate manual and automatic lists; a manual block always applies, the allowlist exempts only from automatic ones. `GET /v1/security/blocks` returns `onAllowlist` (shared `IpBlock`), shown on the Anomalies screen. **Added guard, not in the assessment:** a manual block covering the operator's own address is refused (422). |
| **SEC-006** probe samples | `security/probe.ts`, `monitor.ts`: a probe event stores rule, field and a length range (`sql_tautology in ticket (17-64 characters)`), never the value; a payload typed as the email is not stored as the target. Anomaly detail key is now `lastProbe`. Migration `0041` reduces stored events and anomalies to rule and field. |
| **SEC-007** export buffering | `front-end/src/app/bff/[...path]/route.ts`: successful exports are relayed as a stream, tied to the browser's connection, 5-minute limit. `exports/service.ts`: stops paging when the client has gone (`ExportCancelled`). New budget `limitExport`: 30 per 10 minutes per person. |
| **SEC-008** video copied from a mutable key | `lib/storage.ts`: `stat()` (size + ETag) replaces `size()`; `copy()` takes an ETag precondition (`SourceChangedError`; falls back to an unconditional copy on 501). `donation-media/service.ts`: the published copy is checked again at its final key and removed if not acceptable or of a different size; an already published upload is never written over. |
| **SEC-009** mutable build inputs | Base images pinned by digest in both Dockerfiles; Valkey pinned in `docker-compose.prod.yml`, where **`TAG` is now required** (no `latest`). `ci.yml`: nine actions pinned to commit SHAs; images are built locally, scanned, then pushed and signed; staging verifies signatures and records digests before the (still placeholder) deploy steps. Trivy action moved from `0.28.0` (tag no longer listed) to `v0.36.0`. |

### Database
- `0041_payment_idempotency_and_probe_samples.sql`, `0042_payments_idempotency_key_index.sql` (no-transaction). **Applied to the local ERP**; schema re-introspected.

### Verified
- Typecheck and lint pass in all three workspaces.
- **413 API tests in 32 files** (was 389), passing in two consecutive full runs. New `test/integration/security-assessment.test.ts` (SEC-001, 002, 004, 005, 006, 008), six tests added to `donations-payments.test.ts` (SEC-003), donor lock recovery added to `donor-portal.test.ts`, `probe.test.ts` updated. Payment calls in `logic-rules`, `notifications` and `projects` tests now send the header.
- An earlier full run in this session had 5 failures in one file; its output was not kept. The likely cause was fixed: the new test file reloads the block list, and its clients shared addresses (10.0.0.x) with clients other files had got blocked in the shared test database. It now uses its own range (172.20.x.x). Not proven to be the cause; the two clean runs came after it.
- Fixed a flaky test that was already there (`security-sweep.test.ts`, "changing one character of a real token"): it replaced the end of an Ed25519 signature with zero bits, which leaves about 1 token in 16 unchanged. It now alters a character in the middle.
- **253 portal tests** (was 248): new `app/bff/[...path]/route.test.ts` (5) for export streaming.
- The running dev servers loaded the change (API `/healthz` 200, portal `/login` 200).

### Not verified, and things to know
- **Nothing was seen in a signed-in browser, and the browser (e2e) suite was not run.**
- **The CI workflow has never run** (no git repository): the reordered image job and the signature verification are untested. Action SHAs were resolved from today's tags, not code-reviewed. Deploy steps are still placeholders.
- **SEC-008 was tested with a mock store only**, not against Versity or the production provider.
- **SEC-007 has no load test**; the 30-per-10-minutes budget and 5-minute limit are Claude's choices.
- **SEC-002 decision for the owner:** accept the short per-account lock with email recovery (current), or let a correct password through to the two-step code while locked, or lock per account and address. Not changed without a decision.
- **Any client other than the portal that records payments must now send `Idempotency-Key`.**
- Logs and queue entries written before SEC-004, and backups taken before migration `0041`, may still hold the old values. Alert rules matching old error text need the new fields (`err.code`, `err.constraint`, `err.queryFingerprint`).
- The assessment's partial or blocked checks that are not findings (revocation cache delay T-040, DB TLS and grants T-041, current dependency scan T-045, edge and replica limits T-046/047/057, video metadata T-048) were not worked on.

## 2026-12-04 — Each role sees all records or only its own; Administrator renamed Manager Operations

**Implemented by Claude Code, at the owner's request:** "non super admin / super user only see their added funds, not all; only the super admin sees all; the rest see only their respective added data, designed dynamically. The Admin under the super admin becomes Manager Operations."

### Decisions by the owner (all four recommended options, plus two follow-ups)
- **Donors:** a shared list by name and code, money private. Anyone can find any donor and record a donation for them. Email and phone, Edit and Remove are only for whoever added the donor.
- **Projects:** every project, status and overall funding bar is visible to everyone. On a project's page, the donations funding it are only the caller's own.
- **Setting:** per role, editable by a super admin on a new **Admin → Roles** screen. The super admin is always "all records"; every other role starts as "own records".
- **Audit log and bell:** only about the caller's own records (plus shared ones: projects, users, lookups, online donor sign-ups, anomalies).
- **Impersonation:** only a role set to "all records" may open someone else's portal (today only the super admin), since a view would otherwise show records the user's own screens hide.
- **Owner in a view:** a donor or donation recorded in a super admin's write view belongs to the viewed user. The audit entry still names the super admin.

### Decisions I made (not asked)
- **Ownership:** a donation and everything on it (payments, receipts, allocations, photos and videos) belongs to whoever recorded the donation (`donations.created_by`), whoever recorded the payment. A donor belongs to whoever added it (`donors.created_by`).
- **404, not 403,** for someone else's money record, on reads and writes alike, so its existence is not revealed. Changing someone else's donor is 403, because the donor itself is visible.
- **Email or phone search** finds only the caller's own donors, so a typed address cannot reveal whose donor it is. Name and code search stay shared.
- **Receipts** show the donor's address only to the donor's owner; `donorHasEmail` keeps "Email to donor" working for the donation's owner.
- **Dashboard:** money figures from the caller's own donations, worked out live (the shared materialized view sums everyone's). Project pipeline and families served stay club-wide.
- **Completion reports** stay club-wide (they are project documents and list every funding donor's name).
- **The code stays `admin`;** only the label and description changed. Nothing in code depended on the label.
- **Imports:** donors and donations created by a committed import belong to the importer (the viewed user inside a view).
- A replayed `Idempotency-Key` on `POST /donations` returns the donation only to its owner.

### Database
- `0043_role_data_scope.sql`: `roles.data_scope` (`all`/`own`, default `own`, check `roles_super_sees_all`); `hope_app` may update that column only; permission `roles:manage` (super admin); status label kind `data_scope`; audit action `role_scope_changed`; admin relabelled "Manager Operations".
- `0044_donations_owner_index.sql` (no-transaction): concurrent index `donations_owner_list_idx (created_by, donation_date DESC, id DESC)`.
- **Applied to the local ERP;** schema re-introspected.

### Code
- **Shared:** `rbac.ts` (`DATA_SCOPES`, `DataScope`, `roleScopeUpdateSchema`, `roleCodeParamsSchema`, `RoleSummary`), `roles:manage` in `PERMISSIONS`, `data_scope` in `STATUS_KINDS`, `RoleOption.dataScope`, `MeResponse.dataScope`, `Donor.mine`, `Receipt.donorHasEmail`.
- **API:**
  - New `modules/access/scope.ts`, the one place the rule lives: `scopeOf(req)`, `ownerOf(req)`, `donationsInScope`, `assertInScope` (donation, payment, receipt, allocation, media), `assertOwnsDonor`, `ownsDonor`.
  - New `modules/roles/routes.ts`: `GET /v1/admin/roles`, `PATCH /v1/admin/roles/:code`.
  - Applied in donations, donors (list, detail, search, timeline, edit, remove), payments, receipts (list, detail, issue, email, void, download, preview, ⌘K search), allocations, donation media, search, exports, dashboard, notifications (`ownRecordsOnly`), audit log (`ownRecordsOnly`), impersonations (`seesAllRecords` in `mayView`), users (`impersonable`), auth (`/auth/me` `dataScope`, `impersonationRights`), lookups (`dataScope` on roles), catalog (`RoleInfo.dataScope`, `dataScopeOf`), imports (owner).
- **Portal:**
  - `features/roles/` (API, `roles-view.tsx`, test) and `app/(portal)/admin/roles/{page,loading}.tsx`; sidebar entry "Roles" (`roles:manage`, `g e`).
  - `components/own-records-hint.tsx` on Donations, Payments, Receipts, Allocations, Donors and the dashboard.
  - Donor list and page: "Hidden" contacts and no Edit or Remove for donors added by someone else.
  - Receipts list: "Email on file" when the address is hidden.

### Tests
- **New `backend/test/integration/data-scope.test.ts` (20):**
  - defaults and the new label;
  - lists and detail pages, and 404 with nothing written for eight kinds of change to someone else's money record;
  - Manager Operations own, super admin all;
  - dashboard figures, exports, receipt search;
  - donor contacts, `mine`, email and phone search, edit and remove 403, timeline, the receipt address;
  - shared project totals;
  - audit log and bell;
  - Admin → Roles: who may use it, switching with an audit entry, super admin locked;
  - impersonation closed while own, opened by switching to all, an open view closed by switching back;
  - ownership of a donation made in a super admin's view.
- **Existing API suites** in which one user reads another's records (allocations, donations-payments, donor-portal, donors, impersonations, imports, insights, logic-rules, notifications, privacy, security-sweep, sheet-lookups) now call `seeAllRecordsInThisFile()` (new in `test/helpers.ts`). It sets every role to "all" for that file and back to "own" afterwards; files run one at a time. `rbac.test.ts` (new permission) and `roles-lookups.test.ts` (new label and field) were updated.
- **New portal test** `features/roles/components/roles-view.test.tsx` (4). Fixtures updated for the new fields and label.
- **Browser tests updated, not run:**
  - `04-impersonation.spec.ts`: Manager Operations has no Impersonate while own; a super admin switches the role on Admin → Roles, the view works, and the role is switched back.
  - `05-notifications.spec.ts`: the live new-donor bell test uses the super admin.
  - `03-screens.spec.ts`: scans `/admin/roles`.
  - The pre-existing `import()` type lint error in `04-impersonation.spec.ts` is fixed.
- **Verified:** typecheck and lint in all workspaces; **433 API** (was 413), **257 portal**, 38 shared tests pass.

### Not verified, and things to know
- **Nothing was seen in a browser.** The dev servers were not running at the end of the session, and the e2e suite was not run.
- **Viewers now see no donations at all,** because they record nothing. The same applies to anyone else who records nothing. Switch the role to "All records" in Admin → Roles if Viewers should read everything.
- **In the local ERP,** the owner's own account (Manager Operations) now sees only the donors and donations it recorded, and no longer has Impersonate. `admin@hopeclub.local` (super admin) is unchanged.
- **Records added before today keep their recorder as owner;** records with no recorder (online donor sign-ups, old seed data) are visible in full only to roles that see all. Ownership cannot be transferred yet: there is no "reassign" action.
- **Unread counts:** the live stream still wakes an "own records" user's bell for any notification of a kind their role receives. The browser then re-reads the filtered list, so nothing extra is shown. It costs one extra read.
- **Donor duplicate check:** adding a donor whose email already exists (added by someone else) is still refused as a conflict, which tells the user the address is on file.

## 2026-12-04 — HOPE Club brand colours, Poppins headings, compact sizing

**Implemented by Claude Code, at the owner's request:** "fonts and fields feel a bit too zoomed, make them compact yet visibly fine", and use the colour scheme of https://hopeclub.pk/ in the ERP, kept the same but modernised and interactive.

### What was taken from hopeclub.pk
Read from the live site's computed styles in Chrome:
- **Colours:** navy `#013F8A` (header, buttons), the theme's royal blues `#045CB4` / `#046BD2`, sky blue `#2FA8DF` / `#3BA7DB` (accents, the blue hero bands), deep navy `#0A2A5C` (heading text), pale blue `#F0F5FA` / `#E8F4FB` (section backgrounds).
- **Font:** Poppins. The HOPE Club logo already in the portal uses the same two blues.

### Decision by the owner
Poppins for headings only, Inter for the body, tables and forms. Inter is narrower, so screens stay compact. This adds the dependency `@fontsource/poppins` (self-hosted, Latin, weights 500/600/700), which keeps the CSP's `font-src 'self'`.

### Changes (portal only, no API or database change)
- **`styles/globals.css`:**
  - The teal palette is replaced by `--color-brand-50…950` and `--color-sky-*`.
  - Light theme: primary `#046BD2`, solid buttons `#045CB4` (hover `#013F8A`), new `--heading` (`#0A2A5C`), `--accent` and `--sidebar-active`, background `#F3F7FB`, borders `#DCE5EF`, text `#14223B` / `#5A6B82`.
  - Dark theme: deep navy surfaces with a sky-blue primary.
  - Sign-in backdrop: navy to royal blue with a sky glow.
  - New `.brand-gradient`, `.sidebar-surface` and `.lift`, plus `--shadow-lift`.
  - Contrast stays WCAG AA: royal blue on white 6.5:1, muted text 5.4:1.
- **`app/layout.tsx`:** loads Poppins. `--font-display` is now Poppins.
- **Compact sizing:**
  - Fields, selects, comboboxes and buttons are 36 px (were 40 px); small buttons 28 px.
  - Table cells `px-3 py-2` (were `px-4 py-3`), with an 11 px uppercase header.
  - Card padding 16 px (was 20 px); dialog and sheet padding 20 px.
  - Page titles `text-xl` (were `text-2xl`).
  - Top bar 56 px (was 64 px); sidebar 240 px (was 256 px); sidebar links 36 px.
  - Main content padding reduced and its maximum width raised to 1600 px.
  - Section gaps `gap-6` → `gap-4`.
  - Skeleton heights follow suit.
- **Interactive and modern:**
  - Primary buttons glow in the brand blue on hover; secondary buttons take a blue border and text.
  - Table rows and the header carry a faint blue tint.
  - Sidebar: navy gradient with a sky-blue active bar and icons that scale on hover.
  - Dashboard tiles: a brand gradient strip, a gradient icon chip, and they lift on hover.
  - Card, dialog and sheet titles use Poppins in the heading colour.
- **Files:**
  - `components/ui/{button,input,select,textarea,combobox,table,card,dialog,sheet,skeleton}.tsx`
  - `components/{page-header,shell/sidebar,shell/topbar,shell/portal-shell,shell/user-menu,shell/command-palette}.tsx`
  - `features/dashboard/components/dashboard-overview.tsx`, `features/donors/components/donor-combobox.tsx`
  - the auth and donor-portal headings
  - `gap-6` across feature screens
  - `front-end/package.json`
- **Docs:** `hope-erp/docs/01-frontend.md` (as-built note on the tokens).

### Verification
- Portal typecheck and lint are clean; 257 portal unit tests pass.
- Seen in Chrome on the running dev server, in both themes: the sign-in screen only.

### Not verified
- **Signed-in screens not seen in a browser** (they need sign-in with two-step verification): dashboard, tables, forms, sidebar.
- **e2e not run.** The axe colour-contrast scan in `03-screens.spec.ts` should be run once to confirm the new palette on every screen.

## 2026-12-04 — Fix: donation Record No starts at 1

**Fixed by Claude Code, at the owner's request.** The owner's tracking sheet was only a reference for the donation form's structure. The club's real Record Nos start at 1. Migration `0032` had wrongly started the sequence at 14477 to continue the sheet's numbering.

### Change
- **Migration `0045_donation_record_no_from_one.sql`:**
  - Existing donations are renumbered 1..N, in their previous Record No order.
  - Each renumbering is in the audit log as `RECORD_NO_RENUMBERED`, with no actor, because the migration made it. The status label reads "Record No renumbered".
  - `donation_record_no_seq` now has `START`/`MINVALUE` 1 and continues from N + 1. On an empty database, the first donation is No 1.
  - The migration refuses to run if any old number already lies within 1..N, so the unique index cannot be hit halfway.
  - Nothing else stores the Record No: links, allocations and receipts use `donations.id`.
- **Applied to the local ERP:** the 7 donations, previously 14477–14483, are now 1–7, and the next donation gets 8. Schema re-introspected; there was no change to `schema.ts`.
- **Portal:** the Record No filter's placeholder is now "e.g. 125" (was "e.g. 14477").
- **The reservation of 14271–14476 for the sheet's rows no longer applies.** If the sheet is ever imported, its rows would get new numbers from the sequence.

### Tests
- `sheet-lookups.test.ts`: the sequence starts at 1 with minimum 1. A new donation's number is above the number of existing donations, and numbers are consecutive.
- Three tests assumed 5-digit numbers and were corrected:
  - `security-sweep.test.ts` (mass assignment): a `recordNo` of 999999 sent by the client is ignored.
  - `insights.test.ts`: the XLSX Record No is any positive integer.
  - `data-scope.test.ts`: the export check compares the Record No column instead of searching the whole text, because a small number like "25" also appears inside amounts.
- **Verified:** typecheck and lint pass; 433 API tests pass in a full run.

### Docs
- README (donation form), `02-backend.md`, `03-database.md` (`0032` note and a new `0045` row), and `hope-erp/CLAUDE.md` (migrations `0001`–`0045`).

## 2026-12-07 — Portal moved from port 3100 to 3200 (HMS project closes whatever holds 3100)

**Changed by Claude Code, at the owner's request.**

### Why
- The portal stopped during `npm run dev` with `exit code 4294967295` and no error. Cause: the HMS project on the same machine (`E:\HMS`, worked on by another Claude Code session) runs `web/e2e/real/stack.ps1` for its browser checks. On start and stop that script force-closes whatever listens on 3100, 3101, 8080, 8081 and 8090 (`Stop-Process -Force`, which gives exit code -1 = 4294967295), then starts the HMS web app on 3100. Windows' PowerShell log shows it ran at 10:41:14; the portal stopped at about 10:41:16. Afterwards `localhost:3100` showed the HMS sign-in page.
- The owner chose to move Hope ERP, not HMS. HMS uses none of 3200, 8180, 8190 or 3190.

### Change
- Portal: `next dev` and `next start` on **3200** (`front-end/package.json`).
- `.env` and `.env.example`: `CORS_ORIGINS` and `PORTAL_URL` are `http://localhost:3200`. The API stays on 8180.
- The storage CORS rule is rebuilt from `CORS_ORIGINS` each time the API prepares storage (`ensureBucket`), so uploads follow without manual steps.
- Test origins moved to 3200 to match: `backend/test/{global-setup,helpers}.ts`, `integration/{app,security-sweep}.test.ts`, `backend/scripts/smoke-documents.ts`; portal `bff/[...path]/route.test.ts`, `lib/server/refresh-session.test.ts`.
- Docs: README, `hope-erp/CLAUDE.md`, `hope-erp/docs/02-backend.md` §3, `opus_test_guide.md`. Earlier entries in this log keep the old port, as written at the time. The assessment's `SECURITY_TEST_COVERAGE.csv` is unchanged.
- Unchanged: the e2e and load-test stacks (8190 / 3190).

### Action needed by the owner
- **Google sign-in:** add `http://localhost:3200/bff/donor-portal/auth/google/callback` as an authorised redirect URI on the OAuth client in Google Cloud Console. Until then Google refuses the donor "Continue with Google" button locally (redirect_uri_mismatch). The old 3100 URI can be removed.
- Restart `npm run dev` so the API loads the new `CORS_ORIGINS` / `PORTAL_URL`, then open http://localhost:3200.

### Verified
- 8 portal tests (BFF route, refresh session) and 35 API tests (`app`, `security-sweep`) pass. Full suites not run: only test origin strings changed.

## 2026-12-07 — Donor phone number is required when staff add a donor

**Implemented by Claude Code, at the owner's request:** "in the donor addition we need to make the donor phone number required, previously it is optional."

### Behaviour
- **New donor** (Donors → New donor, and the "new donor" sheet opened from the New donation form): Phone is marked required. Saving without it shows "Enter the donor's phone number" and nothing is sent. The format rule is unchanged ("Enter a valid phone number").
- **Edit donor:** the phone number can be changed but not removed. Editing a donor recorded before this rule without a phone asks for one before saving.
- **API:** `POST /v1/donors` answers 422 on `phone` when it is missing, empty or null. `PATCH /v1/donors/:id` refuses `phone: null` or `""`; a PATCH that leaves `phone` out is still accepted.

### Decisions I made (not asked; say if any should differ)
- **Existing donors are not changed.** Donors without a phone stay as they are; the database column stays nullable (no migration). They get a phone the next time someone edits them in the portal.
- **Not covered by the rule:** donor records created automatically by an online donor sign-up (registration and Google only ask for name and email), and spreadsheet imports (rows without a phone are still imported). Say if either should require a phone too.

### Files
- `packages/shared/src/donors.ts`: `requiredPhone` (one message for missing, stops before the format check) used by `donorCreateSchema` and `donorUpdateSchema`.
- `front-end/src/features/donors/components/donor-form-sheet.tsx`: Phone marked required.
- Docs: `hope-erp/docs/02-backend.md` §donors, README (donation form section).

### Tests
- New: `front-end/src/features/donors/components/donor-form-sheet.test.tsx` (2: create blocked without phone, edit of a phoneless donor asks for one); in `backend/test/integration/donors.test.ts` (3: 422 for missing, blank and null phone with nothing written; phone changed but never cleared; a phoneless older donor still editable by a PATCH without phone); in `packages/shared/src/schemas.test.ts` (2).
- 47 existing API test calls that created donors without a phone now send one (`+92 300 1234567`), plus `receipts.test.ts` and the `rbac.test.ts` payload. Browser test `02-workflow.spec.ts` fills Phone (not run).
- **Verified:** typecheck and lint in all workspaces; 436 API, 259 portal and 40 shared tests pass.
- Not seen in a signed-in browser.

## 2026-12-16 — Team set-up: Codex joins as lead front-end developer

**Done by Claude Code, at the owner's request.** Documentation only; no application code changed, so no tests were run.

### Roles (owner's decision)
- **Claude Code:** project manager and team lead, lead senior backend developer, database administrator / developer. Owns `backend/`, `hope-erp/db/`, `packages/shared/` (the API contract), the specs and build plan, and the review of Codex's work.
- **Codex:** lead front-end developer. Owns `front-end/` (staff portal, donor portal, unit and browser tests).
- **Owner:** decides features and business rules, gives Claude's handoffs to Codex, and reports back.

### How work moves
- The owner gives a new feature to Claude. Claude settles the open decisions with the owner, builds and tests the API, database and shared schemas, then writes a handoff `team/handoffs/FE-NNN-<slug>.md`.
- The owner passes the handoff to Codex. Codex builds it in `front-end/`, fills in the "Codex report" at the bottom of the handoff and writes its own entry here.
- Claude reviews the work against the handoff's acceptance criteria. Claude either accepts it or writes a follow-up handoff (`FE-NNNb`).

### Files
- `AGENTS.md` (new, repository root): Codex's standing context. Covers the team, the handoff flow, what to read before each task, which paths Codex may change (`front-end/` yes; `backend/`, `packages/shared/`, `hope-erp/db/` read-only), rules never to bend, the Windows environment (ports, `npm run dev` left running, no records in the dev database, browser tests beside dev in PowerShell), no git, definition of done, and the format of its `app_context.md` entries.
- `front-end/AGENTS.md` (new): front-end engineering rules taken from the code as built. Covers the BFF and API clients, always-fresh queries and key factories, 20-row keyset grids and nuqs filters, lookups from the database, money as strings, permissions and data scope, impersonation views, forms, the HOPE Club design tokens and compact sizing, accessibility, security, performance and tests.
- `team/README.md` (new): roles, who changes which files, the feature flow and handoff statuses, shared rules.
- `team/handoffs/README.md` (new): the handoff index (empty).
- `team/handoffs/_TEMPLATE.md` (new): the handoff template. Sections: goal, decisions already made, API contract, what to build, acceptance criteria, out of scope, pointers. Ends with the Codex report: AC table, files, tests, browser check, deviations, requests to Claude, questions for the owner, found along the way.
- `hope-erp/CLAUDE.md`: new section "Team (since 2026-12-16)".

### Things to know
- `packages/shared` is the contract between the two sides. Only Claude changes it; Codex asks for changes in its report.
- Backend-only or database-only work needs no handoff. Front-end-only work still goes through one.
- Every helper, file and command named in the two `AGENTS.md` files was checked against the current code.

## 2026-12-16 — Donor identity: phone numbers, setup codes, link requests, journey

**Done by Claude Code (backend, database, shared contract). Front-end handed to Codex as `team/handoffs/FE-001-donor-identity.md`.**

### Owner's decisions (16 Dec 2026)
- A phone number is required and belongs to one active donor only.
- After signing up (Google or password) a donor is asked for their phone number first. The number finds their donor record or creates one with a new Donor ID.
- A number that is on a record staff added is linked only after staff confirm, unless that record also has the account's confirmed email.
- Staff can give a donor portal access: the Donor ID plus a one-time setup code (7 days, 5 tries, a new code cancels the old one). The donor then chooses a password and signs in with the Donor ID.
- Donors can download the completion report of a finished project their donation funds, in a copy without other donors' names.

### Behaviour (API)
- **No donor record without a phone number.** An account confirmed by email link, reset or Google is still linked at once to the active record with its address. Otherwise it stays unlinked (`state: "needs_phone"`). Every donor data route then answers 403 `donor-not-linked` until `POST /donor-portal/me/phone` finds or creates the record.
- **Phone step outcomes:** a new record (owner-less, "Donor registered online" notification); the account's own record gets its first number; linked at once (same email on the record); or a link request that staff confirm or reject (`donor_link_request` notification on the donor's page). The 409s are `link-request-pending`, `phone-already-set`, `record-has-account` and `link-rejected`.
- **Staff endpoints:** `GET /donors/:id/portal-access`; `POST /donors/:id/portal-access/code` (shown once) and `…/code/revoke`; `GET /donor-link-requests`; `POST /donor-link-requests/:id/confirm` and `…/reject`.
  - Only the donor's owner with `donors:write` may act on these.
  - A super admin's name is hidden from anyone who is not a super admin.
- **Setup and sign-in:** `POST /donor-portal/auth/setup/check` and `/auth/setup`. Sign-in now takes `{identifier, password}`, where the identifier is an email or a Donor ID; `email` is still accepted.
- **Duplicate phones:** staff adding or editing a donor onto a taken number get 409 on `phone`, naming the donor who has it. Imports match existing donors by phone after email, and reject a second new donor with the same number in one file.
- **Journey:** `DonorDonationDetail.journey` has five steps and the dated events: payments, receipts, allocations, the project's status changes from the allocation on, photos per day, and reports. `DonorDonation.currentStep` is the last step reached.
- **Completion reports:** the worker now also renders `<reportNo>-donor.pdf` without the "Funded by" row. `GET /donor-portal/projects/:id/completion-report` serves it to donors whose donation funds the project.

### Files
- **Database:**
  - `0046_donor_identity.sql` (accounts without email, `donor_access_codes`, `donor_link_requests`, `project_status_history` with its trigger and back-fill, `data_backfills`, the donors'-copy columns, labels, notification kind)
  - `0047_donor_report_download_label.sql`
  - `0048_donor_phones_rehashed.sql` (gate)
  - `0049_donors_phone_unique_index.sql` (concurrent unique index)
  - `0050_drop_donors_phone_hash_idx.sql`
- **Script:** `backend/scripts/rehash-donor-phones.ts` (`npm run db:rehash-donor-phones`).
- **Shared:**
  - `packages/shared/src/donor-portal.ts`: login by identifier, setup and phone schemas, `DonorSession.state` and `linkRequest`, the journey types.
  - `donor-access.ts` (new): the staff contract.
  - `constants.ts`: setup-code constants.
  - `lookups.ts`: three new status kinds.
- **Backend:**
  - `modules/donor-portal/service.ts`, `repository.ts`, `routes.ts`, `cookies.ts`, `content.ts`
  - `modules/donor-access/` (new)
  - `modules/donors/contacts.ts` (`canonicalPhone`, `accessCodeLookup`), `modules/donors/service.ts`
  - `modules/imports/*`, `modules/reports/*`
  - `middleware/authorize.ts` (`donorRoute({ linked })`), `middleware/csrf.ts`, `lib/problem.ts`, `types/express.d.ts`, `routes.ts`
  - `scripts/e2e-api.ts`: new seeded donors `donorNeedsPhone`, `donorLinkTarget`, `donorSetup`.
- **Docs:** `README.md` (Donor portal), `hope-erp/docs/02-backend.md` (Donor identity), `hope-erp/docs/03-database.md` (0046–0050), `hope-erp/CLAUDE.md` (migrations 0001–0050).

### Tests
- New `test/integration/donor-identity.test.ts`, 18 tests:
  - phone canonical form and uniqueness, including in the database
  - the phone step (each outcome, confirm, reject, cancel)
  - setup codes (setup, sign-in by Donor ID, single answer on refusal, 5 tries, expiry, renewal, reset, permissions)
  - the journey, and the donors' copy of the report without other donors' names
- **Updated tests:**
  - `donor-portal.test.ts` now covers the phone step.
  - `rbac.test.ts` route lists.
  - Every test that created donors now uses `uniquePhone()` from `test/helpers.ts`.
- **Verified:**
  - Backend typecheck and lint pass.
  - 454 API tests pass (34 files).
  - 40 shared tests pass.
- **Front-end (not changed by me):**
  - Typecheck now fails in `donor-login-form.tsx` and `src/test/lookups.ts`.
  - 1 of 259 tests fails (`donor-auth.test.tsx`, resend confirmation).
  - Both are the first step of FE-001. At runtime the current sign-in form still works, because the API maps `email` to `identifier`.

### Not done, and things to know
- **Development database:** 0046 and 0047 are applied. 0048–0050 wait, because `db:rehash-donor-phones` found DN-000001 and DN-000007 sharing a number. The owner must change one number or remove the duplicate, then run `npm run db:rehash-donor-phones` and `npm run db:migrate`.
  - Until then the unique index isn't in place.
  - Until then, searching by phone may miss donors whose stored number wasn't in the canonical form.
- **Completion reports generated before today** have no donors' copy until staff generate them again.
- **Phone step enforcement:** a linked account whose record has no number is shown the phone step by the portal, but the API still serves its donations. Only unlinked accounts are blocked server-side.
- **Not checked:** no browser or e2e run, since the front-end isn't built yet.

## 2026-12-16 — Phone rule applies from now on; existing shared numbers kept

**Done by Claude Code, at the owner's request:** "Leave the previous donors duplication as it is just from now on we'll keep the phone number striction implemented."

### Behaviour
- Active donors that already shared a phone number on 16 Dec 2026 keep it. In development that is DN-000001 and DN-000007. They are marked `phone_shared_before_rule`.
- Saving such a donor with its own number works.
- Nobody new can take that number. A staff add or edit gets 409 naming the earliest donor that has it.
- Giving a marked donor a number of its own brings it under the rule.
- A portal account that types a number several records share gets 409 `phone-shared` ("please contact HOPE Club"), unless one of those records has the account's confirmed address. Staff can still give that donor a setup code.
- An import row whose number is on several donors is rejected, so staff record it by hand.
- Every other rule from the previous entry is unchanged. The phone number is now checked only when it is new or changed, for every donor.

### Files
- **Migrations:**
  - `0048_donor_phones_rehashed.sql`: still waits for the rehash; now also adds `donors.phone_shared_before_rule` and marks existing shared numbers.
  - `0049_donors_phone_unique_index.sql`: the unique index skips marked donors.
  - `0050` removed: `donors_phone_hash_idx` stays, so the marked donors are still found by phone.
  - None of these had run anywhere before this change.
- **Script:** `backend/scripts/rehash-donor-phones.ts` now finishes even when numbers are shared, listing them as kept.
- **Backend:**
  - `modules/donors/service.ts` and `repository.ts`: check only new or changed numbers; clear the mark when the number changes.
  - `modules/donor-portal/repository.ts` and `service.ts`: several matches → `phone-shared`.
  - `modules/imports/repository.ts` and `service.ts`.
  - `src/db/schema.ts` regenerated.
- **Docs:** `README.md`, `02-backend.md`, `03-database.md`, `hope-erp/CLAUDE.md` (migrations 0001–0049), and FE-001 (the `phone-shared` slug).

### Development database
- `npm run db:rehash-donor-phones` checked 2 numbers, changed none, and listed DN-000001 and DN-000007 as kept.
- `npm run db:migrate` applied 0048 and 0049. `npm run db:introspect` was run.

### Tests
- New test in `donor-identity.test.ts`: donors that shared a number before the rule.
- 455 API tests pass (34 files). Backend typecheck and lint are clean.

## 2026-12-16 — Donor portal access and donation history (FE-001)

**Implemented by Codex, from handoff `team/handoffs/FE-001-donor-identity.md`.**

### Behaviour
- Donors can sign in by email or Donor ID and choose a password with a staff setup code. The phone step handles all five server conflicts, including a number shared by older records. Pending donors can cancel or see a staff rejection note after review.
- Staff open Portal requests from Donors and manage codes and requests on the donor record. The issued code disappears when its dialog closes.
- Active donors see the current step, a dated journey and links to available donor copies of reports.

### Files
- `front-end/src/features/{donor-auth,donor-portal,donors}`, the setup, recovery, donor home, donation detail and request routes in `front-end/src/app`, `lib/donor-auth.ts`, `lib/donor-client.ts`, `test/lookups.ts` and colocated tests.
- `front-end/e2e/{helpers.ts,03-screens.spec.ts,06-donor-portal.spec.ts,donor-identity.spec.ts}`, front-end spec, FE-001 report and handoff index.

### Tests
- Front-end and shared typechecks and front-end lint passed. 288 front-end tests passed across 43 files, including 29 new tests. Playwright listed 30 tests in 7 files.

### Not verified, and things to know
- Playwright failed before launch with `spawn EPERM`. No browser, theme, phone-width, axe or live download checks completed. The single unlinked fixture requires separate stacks for the normal confirmation flow and the `E2E_NEW_DONOR=1` new-number variant.
- The donor session stays server-rendered. Phone updates refresh the route and waiting donors get a fresh check on focus. Code setup locally extends the first-step schema to share form fields. Donor card percentages now use decimal arithmetic.

## 2026-12-16 — Review of FE-001 (donor identity screens); follow-up FE-001b

**Review by Claude Code of Codex's FE-001.**

### Result
- **The screens are accepted on review.** They cover the sign-in by email or Donor ID, `/donor/setup`, the phone dialog and waiting screen, the journey tracker, history and report downloads, the Portal access card and `/donors/link-requests`. Each matches the handoff, with no business rule added on the client.
  - The issued setup code lives only in the dialog's own state.
  - A change of session state remounts the donor gate.
- **Front-end checks, re-run by Claude:** typecheck and lint are clean, and 288 unit tests pass (43 files).
- **Browser tests, run by Claude beside dev:** 13 passed, 11 failed and 6 did not run. Codex couldn't run them (`spawn EPERM`). None of the failures is a defect in the FE-001 screens. The causes:
  - The new tests sign in the super admin 8 times; the limit is 5 per 15 minutes. That broke `04`, `05`, `06` and the identity test that follows.
  - The setup test filled the sign-in page before `/donor/setup` had loaded.
  - The donor-screens accessibility scan used `browser.newPage()`, which axe refuses.
  - **Older:** `02-workflow`'s overpayment test sends no `Idempotency-Key`, which payments have required since 1 Dec.
  - **Older:** colour contrast of the table headers (`components/ui/table.tsx`) and of a badge on `/my`.
- FE-001 is set to "Changes requested". **Follow-up `team/handoffs/FE-001b-browser-tests.md`** covers all of the above.

### Seed data changed (`backend/scripts/e2e-api.ts`)
- New account `donorNewRecord`: confirmed and unlinked, with a fresh phone number, so both phone outcomes run in one run. Codex asked for it.
- `donorLinkTarget` and `donorSetup` are now created by `regular_admin`, so that account (own records only) can confirm their link and manage their code without using the super admin's sign-ins.
- Backend typecheck and lint are clean.

## 2026-12-16 — Browser test repairs and contrast (FE-001b)

**Implemented by Codex, from handoff `team/handoffs/FE-001b-browser-tests.md`.**

### Behaviour
- Table headers and warning badges such as Partial have higher contrast. No other screen behaviour changed.
- The browser suite runs both phone outcomes on separate fixtures, waits for the setup page and uses an explicit browser context for donor accessibility scans. Staff sign-ins stay within five per account in an uninterrupted run. Overpayment requests include an idempotency key.

### Files
- `front-end/e2e/{01-auth,02-workflow,03-screens,04-impersonation,05-notifications,06-donor-portal,donor-identity}.spec.ts` and `helpers.ts`.
- `front-end/src/components/ui/{table,badge,contrast.test}.tsx`, `hope-erp/docs/01-frontend.md`, FE-001b report and handoff index.

### Tests
- Front-end typecheck and lint passed. All 290 unit tests passed in 44 files. Playwright listed 31 tests in 7 files.

### Not verified, and things to know
- Full and targeted browser runs stopped at `Error: spawn EPERM`. No visual or live axe verification. Token calculations exceeded 4.5:1 in both themes. The report requests a full browser run from Claude.
- The notifications test now supplies a required phone number. The two identity flows no longer require separate runs or an environment switch.

## 2026-12-16 — Review of FE-001b (browser tests); follow-up FE-001c

**Review by Claude Code of Codex's FE-001b.**

### Result
- **Front-end checks, re-run by Claude:** typecheck and lint are clean, and 290 unit tests pass (44 files).
- **Full browser suite, run by Claude beside dev** (Codex still gets `spawn EPERM`): **28 of 31 pass.** That includes:
  - all three donor identity tests and both phone outcomes in one run;
  - the light-theme scans of every list screen, so the table-header and badge contrast fixes hold.
- **Three failures remain:**
  - **A real accessibility defect, older than FE-001:** the donor announcements panel's "Mark as read" button is labelled `Mark “<title>” as read`. Its accessible name doesn't contain its visible text (axe `label-content-name-mismatch`). Earlier runs never reached this scan.
  - **Test timing:** `03-screens` presses Ctrl+K before the dashboard has loaded.
  - **A knock-on failure:** the restart after that failure signed the super admin in a sixth time, which locked `05-notifications` "inside a view…". The suite plans exactly 5 of the 5 sign-ins allowed per 15 minutes, so there is no headroom.
- FE-001b is set to "Changes requested". **Follow-up `team/handoffs/FE-001c-last-browser-failures.md`.**
- No backend changes.

## 2026-12-16 — Donor announcement labels and browser test timing (FE-001c)

**Implemented by Codex, from handoff `team/handoffs/FE-001c-last-browser-failures.md`.**

### Behaviour
- The donor panel’s accessible button name begins with “Mark as read” and includes the announcement title. The banner’s existing “Got it” label already matched its visible wording.
- The dashboard shortcut checks wait for the heading and network idle. The notification tests share a super-admin session, bringing the planned super-admin sign-ins to four.

### Files
- `front-end/src/features/donor-portal/components/donor-announcements.tsx` and its unit test, `front-end/e2e/03-screens.spec.ts`, `front-end/e2e/05-notifications.spec.ts`, the front-end spec, FE-001c report and handoff index.

### Tests
- Front-end typecheck and lint passed. All 290 unit tests in 44 files passed, including the updated assertions for both announcement buttons. Playwright listed 31 tests in 7 files.

### Not verified, and things to know
- The focused browser run failed to start with `spawn EPERM`. No browser or visual checks completed. The owner will rerun the full suite.

## 2026-12-16 — FE-001 donor identity accepted (review of FE-001c)

**Review by Claude Code of Codex's FE-001c; FE-001, FE-001b and FE-001c accepted.**

### Result
- **Front-end checks, re-run by Claude:** typecheck and lint are clean, and 290 unit tests pass (44 files).
- **Full browser suite, run by Claude beside dev** (Codex still gets `spawn EPERM`): **all 31 tests pass**, in 2.9 minutes, in one run. The run covers:
  - donor setup by code;
  - both phone outcomes: a new record, and staff confirming a link;
  - the donation history;
  - the accessibility scans of every screen, the donor screens included, in both themes.
- **FE-001c fixes confirmed:**
  - The donor announcements "Mark as read" button is now labelled `Mark as read: <title>`.
  - The Ctrl+K steps wait for the dashboard to load.
  - The super admin signs in 4 times per run, which leaves room for one retry.
- The handoff index and the status of all three handoffs are set to Accepted.

### Not verified
- Claude did not look at the screens by hand in a browser. The coverage is the browser tests and their accessibility scans, which run at 1280 px and at 360 px in dark theme.

## 2026-12-16 — Staff invitations by email; Gmail as the sender (backend; FE-002 for the screens)

**Owner's request:**
- Staff are invited by email and choose their own password; the temporary password field goes.
- Manager Operations can invite anyone except a super admin.
- "Forgot password" mail goes through the owner's Gmail.
- The owner asked whether donors who sign in with Google stay signed in.

### Owner's decisions
- An invitation link lasts **1 hour**.
- An admin's "Reset password" **emails a link** instead of setting a temporary password.
- After choosing a password, the invited person goes **straight to two-step setup**.

### Behaviour (API)
- **Inviting.** `POST /v1/admin/users` takes `{ email, fullName, role, avatarKey? }`. It creates the account **without a password** (`users.password_hash` NULL) and emails a single-use link to `/accept-invite?token=…`, valid for 1 hour. It is audited as `USER_INVITED`. An old client that still sends `password` is ignored and the person is invited.
- **`AdminUser.invitation`** is `{ status: pending | expired, sentAt, expiresAt }` until the user has a password, then `null`.
- **`POST /v1/admin/users/:id/resend-invite`** sends a new link and cancels the old one. It answers 409 `invitation-accepted` or `user-inactive`.
- **`POST /v1/admin/users/:id/reset-password` now takes no body.** It emails a reset link (5 minutes), signs the user out everywhere and audits `USER_PASSWORD_RESET_LINK_SENT`. It answers 409 `invitation-pending` before the invitation is accepted, and `user-inactive` for a deactivated account.
- **Public `POST /v1/auth/invite/check`** answers `{ email, fullName, roleLabel, expiresAt }`.
- **Public `POST /v1/auth/invite/accept`** takes `{ token, password }`. It checks the password policy and the breach list, sets the password, uses up all of the user's links and audits `AUTH_INVITE_ACCEPTED`. It then answers like `/auth/login`: an MFA ticket with `enrollmentRequired`. Both endpoints are rate limited like the password reset ones and exempt from the CSRF token.
- **Sign-in:** an invited account without a password is refused like a wrong password, with the same timing.
- **Invitation and reset links are separate.** An invitation link can't be used as a reset link, and the reverse (`password_reset_tokens.purpose`).
- **Who can invite:** unchanged. Only roles with `users:manage` (the super admin and Manager Operations), and only a super admin may give the super admin role.

### Email through Gmail
- `GMAIL_USER` and `GMAIL_APP_PASSWORD` must be set both or neither; spaces in the app password are ignored. When set, they win over `SMTP_URL`.
- Mail goes through smtp.gmail.com:465, from the Gmail address with `MAIL_FROM`'s display name. Every email uses it: staff invitations and resets, donor confirmation and resets, and receipts.
- In production, either `SMTP_URL` or the Gmail pair is required. `docker-compose.prod.yml` passes all three, so `SMTP_URL` is no longer mandatory there.
- **The owner's Gmail settings log in** (checked with an SMTP login only; no email was sent).
- Tests and the browser-test stack strip both variables.

### Donor sessions (question 4)
- Already built:
  - "Continue with Google" is on the donor side of `/login`.
  - Sessions last 30 days and survive closing the browser.
  - `/login?as=donor` sends a signed-in donor to `/my`.
- Gap: `/` always goes to `/dashboard` (staff). FE-002 makes `/` and `/login` send a donor-only session to the donor home.

### Files
- **Migration:** `hope-erp/db/migrations/0050_staff_invitations.sql`. It makes `users.password_hash` nullable, adds `password_reset_tokens.purpose` (reset/invite) with a partial index, and adds 4 audit labels. Applied to the dev database; `schema.ts` was regenerated.
- **Shared:**
  - `packages/shared/src/users.ts`: `userCreateSchema` without password; `userPasswordResetSchema` removed; `STAFF_INVITE_TTL_MINUTES`, `AdminUserInvitation`, `AdminUser.invitation` added.
  - `packages/shared/src/auth.ts`: `inviteCheckSchema`, `InviteStatus`, `inviteAcceptSchema`.
- **Backend:**
  - `backend/src/modules/users/{service,controller,routes,repository}.ts`
  - `backend/src/modules/auth/{service,controller,routes,repository}.ts`
  - `backend/src/middleware/csrf.ts`
  - `backend/src/config/env.ts` and `backend/src/lib/mailer.ts` (Gmail transport, `displayNameOf`)
- **Browser-test stack:** `backend/scripts/e2e-api.ts` strips the Gmail variables and writes every email to `front-end/e2e/.auth/outbox.jsonl`, so browser tests can follow links.
- **Config and docs:** `.env.example`, `docker-compose.prod.yml`, `README.md`, `hope-erp/docs/02-backend.md`, `hope-erp/docs/03-database.md`, `hope-erp/CLAUDE.md`.
- **Handoff:** `team/handoffs/FE-002-staff-invitations.md`.

### Tests
- `backend/test/integration/users.test.ts`: the invite and reset tests were rewritten.
  - **Invitations:** no password, the link is emailed, and the user can't sign in yet. Accepting leads to the MFA enrolment ticket, and the link works only once. A link expires after an hour, and resending cancels the old one. Deactivating stops the link. Invitation links and reset links can't be swapped. The response holds no secrets.
  - **Reset password:** it emails a link and clears a lockout, and it is refused for a user who hasn't accepted the invitation.
- `app.test.ts`: the Gmail settings validation and the sender display name.
- `rbac.test.ts`: the two new public routes.
- **Backend:** 460 passed (34 files), with lint and typecheck clean. **Shared:** typecheck clean, 40 passed.

### Not verified, and things to know
- **The front-end typecheck is broken by the shared changes** (`userPasswordResetSchema` removed, `password` gone from `UserCreate`). FE-002 step 1 fixes it. Until then the dev portal still runs: the old "New user" form still works, and the password it sends is ignored. The old "Reset password" dialog also works and now sends an email.
- **Links use `PORTAL_URL`.** In development that's `http://localhost:3200`, so invitation links open only on this machine until the portal is deployed.
- **Gmail limits:** a personal Gmail account sends at most about 500 emails a day, so a first invitation of 700–1,000 staff needs to be spread over 2 days or sent from Google Workspace (about 2,000 a day). For production, build plan M9 (a transactional mail provider) is still the better choice.
- No real email was sent during testing.

## 2026-12-16 — Fix: staff portal build error after the invitation change

- **What broke:** removing `userPasswordResetSchema` from `@hope/shared` stopped the running portal from compiling. Turbopack refuses an import that doesn't exist, and `features/users/components/reset-password-dialog.tsx` still imports it through `lazy-forms.ts`, which loads on `/donors`. The owner saw "Export userPasswordResetSchema doesn't exist in target module".
- **Fix:** `packages/shared/src/users.ts` exports `userPasswordResetSchema` and `UserPasswordReset` again, marked `@deprecated`, until FE-002 replaces the dialog. The API still ignores any body on `reset-password` and emails a link.
- **Checked:**
  - Every runtime import from `@hope/shared` in `front-end/src` (305 files) exists.
  - The shared and backend typechecks are clean.
  - The front-end typecheck still reports errors in the "New user" sheet and two test fixtures. FE-002 step 1 fixes those, and they don't stop the dev build.
- **Lesson:** an export the portal still uses comes out only after the front-end has moved off it. Until then, mark it `@deprecated` instead of removing it.

## 2026-12-16 — Staff invitations, emailed resets and donor home redirect (FE-002)

**Implemented by Codex, from handoff `team/handoffs/FE-002-staff-invitations.md`.**

### Behaviour
- Users shows pending and expired invitations with local expiry times. Administrators invite staff, resend links and confirm reset emails without handling another person's password.
- At `/accept-invite`, the recipient checks their name, email and role, chooses a password and continues to MFA setup or the dashboard. An invalid or used link explains how to request another.
- Donors with a live session and no staff session land on `/my` from `/` and `/login`. Staff sessions take priority.

### Files
- Updated `front-end/src/features/users/` API, hooks, sheet, dialogs, grid and tests. Removed the temporary password field, generator and generator tests.
- Added `app/(auth)/accept-invite/page.tsx`, the form and tests under `features/auth/components/`, invitation calls in `features/auth/api.ts` and donor routing tests beside `proxy.ts` under `front-end/src/`.
- Added `front-end/e2e/invitation.ts` and `staff-invite.spec.ts`. Updated the workflow, screens and donor portal specs, front-end spec and handoff records.

### Tests
- Front-end and shared typechecks and front-end lint passed. All 305 front-end tests passed in 46 files, including MSW invitation and reset tests and proxy session tests.
- Playwright discovered 33 tests in 8 files. Lookups and audit/import reuse a super-admin session, keeping sign-ins to four for super admin and five for Manager Operations.

### Not verified, and things to know
- Both browser stack ports were occupied. Playwright stopped at the 8190 health check. Separate Chromium launch failed with `spawn EPERM`. Browser flows, axe and light/dark desktop and phone checks await a fresh run.
- The deprecated reset exports are unused. Resend follows the controller's 200 response with the updated user. The shared comment still says 204.

## 2026-12-16 — Review of FE-002 (staff invitations); follow-up FE-002b

**Review by Claude Code of Codex's FE-002.**

### Result
- **The screens are accepted on review.** Claude checked them by hand in Chrome on the disposable stack (:8190/:3190):
  - The invite sheet has no password field.
  - The "Invitation sent" toast appears, and the "Invited" badge shows its expiry tooltip.
  - An invited user's menu shows only Edit, Resend invitation and Deactivate.
  - The invitation email text, captured in the outbox, is right.
  - `/accept-invite` shows a welcome and the password step, then goes straight to two-step setup.
  - A used link shows the expired state.
- **Front-end checks, re-run by Claude:** typecheck and lint are clean, and 305 unit tests pass (46 files). Shared: 40 tests pass. The backend typecheck is clean.
- **Shared cleanup, as Codex asked:** the deprecated `userPasswordResetSchema` and `UserPasswordReset` are removed from `packages/shared/src/users.ts`, and the resend comment now says 200 with the AdminUser. Nothing in `front-end/src` or `backend/src` still uses either.
- **Full browser suite:** 28 passed, 4 failed and 1 did not run. A rerun of the three failing files failed the same way.
  - **Three failures in `04` and `05`.** A click on a Users row's "⋯" straight after `goto` is lost, because the server-rendered button isn't hydrated yet. Claude reproduced this with a stand-alone Playwright script: the click opens 0 menu items straight away, and 7 items (Impersonate included) after `networkidle`.
  - **`staff-invite`.** It opens the menu before the debounced search has settled, so "Resend invitation" never becomes stable.
  - **`05`, full run only:** two staff Email fields were present at once on `/login`.
- FE-002 is set to "Changes requested". **Follow-up `team/handoffs/FE-002b-browser-test-timing.md`.**

### Housekeeping
- Codex couldn't run the browser suite earlier because Claude's Chrome walkthrough stack still held ports 8190 and 3190. The `next dev` and `e2e-api` processes outlived the task stop on Windows. Claude stopped them by process id: only the ones it had started, identified by their command lines. The ports are free.
- `next-env.d.ts` was restored after every run.

## 2026-12-16 — Wait for Users and staff sign-in to become interactive (FE-002b)

**Implemented by Codex, from handoff `team/handoffs/FE-002b-browser-test-timing.md`.**

### Behaviour
- The Users row menus and Invite user button stay disabled until React can handle clicks.
- Browser tests wait for an idle Users grid and an enabled trigger, confirm the menu opened, and wait for the invitation search URL and single-result footer. Staff sign-in waits for one visible staff form.

### Files
- Updated `front-end/src/features/users/components/users-view.tsx` and its test, plus `front-end/e2e/helpers.ts`, `04-impersonation.spec.ts`, `05-notifications.spec.ts` and `staff-invite.spec.ts`.
- Updated `hope-erp/docs/01-frontend.md` and the FE-002b handoff records.

### Tests
- Front-end typecheck and lint passed. All 306 unit tests passed in 46 files, including the new server-render and hydration test. Playwright discovered 33 tests in 8 files.

### Not verified, and things to know
- The full browser run stopped with `Error: spawn EPERM` before any tests ran. Browser and visual checks remain pending. Static sign-in counts remain four for super admin and five for Manager Operations.

## 2026-12-16 — Staff invitations accepted (review of FE-002b)

**Review by Claude Code of Codex's FE-002b; FE-002 and FE-002b accepted.**

### Result
- **Front-end checks, re-run by Claude:** typecheck and lint are clean (lint exit 0), and 306 unit tests pass (46 files).
- **Full browser suite, run by Claude beside dev** (Codex still gets `spawn EPERM`): **all 33 tests pass** in one run (7.0 minutes). The run covers the staff invitation flow end to end: invite, resend, old link expired, new link, password, two-step enrolment, then an emailed password reset. It also covers the donor home redirect and every earlier flow.
- **Codex's fix** (`users-view.tsx`):
  - The Users grid's row menus and the "Invite user" button render disabled on the server, and are enabled once React has hydrated (`useSyncExternalStore`). An early click by a real user is therefore not silently lost either.
  - The browser tests open row menus through one helper, `openUserMenu`, which waits for the enabled button and checks that the menu opened.
  - `signIn` waits for exactly one visible staff form.
- The handoff index and both handoffs are set to Accepted.

### Not verified, and things to know
- **Codex's finding:** the auth shell's Suspense fallback also renders its children, so for a moment a staff sign-in form can be in the page twice. The tests now cope with it, but the cause wasn't traced. It's harmless for users, and only worth a look if it causes trouble.
- The suite took 7.0 minutes, against 2.9 minutes on 16 Dec for FE-001c. That's longer, mostly because of the new invitation test and the added waits for the page to settle. Worth watching.

## 2026-12-16 — Receipts on WhatsApp (backend); handoff FE-003

**Implemented by Claude Code (backend, database, shared contract). Front end: `team/handoffs/FE-003-receipt-whatsapp.md` for Codex.**

### Behaviour
- Staff with `receipts:issue` can send a receipt's PDF to the donor on WhatsApp, with an editable message. It goes through the club's Whatix service (`https://whatix.brandmatrix.net/api/external/v1`), which sends from one fixed WhatsApp number.
- **Owner's rules (16 Dec 2026):**
  - always the phone number on the donor's record, converted to WhatsApp form (0300 1234567 → 923001234567); no typed number;
  - masked (`+92 300 ••• 4567`) for staff who didn't add the donor;
  - offered in the receipt's menu and straight after issuing.
- `GET /v1/receipts/:id/whatsapp` returns the send window's content:
  - the number (masked or full) and a suggested message (amount, receipt number);
  - the PDF name and the last send time;
  - any blocker (`not-configured`, `no-phone`, `voided`, `pdf-pending`);
  - Whatix's live state (ready, people left today), cached for 30 s.
- `POST /v1/receipts/:id/whatsapp {sendId, caption}`:
  - Sends the stored PDF with the caption (at most 1024 characters, may be empty).
  - `Idempotency-Key: hope-receipt-<sendId>`, so retries never send twice.
  - Answers 200 `{receiptId, to, sentAt}`, or a `whatsapp-*` problem mapped from Whatix's answer: limit 429 with Retry-After, offline 503, failed/unconfirmed 502, rejected 422, key or IP refused → 503 not-configured, no answer in 25 s → 504 timeout.
  - The 25 s limit is under the portal proxy's 30 s.
- **Recording:**
  - Each send sets `receipts.whatsapp_sent_at`; the receipt's status is left alone, because issued/emailed is about email.
  - It writes an audit entry `RECEIPT_WHATSAPP_SENT` with the receipt number, the number's last four digits only, Whatix's message id and whether the answer was a replay.
- `Receipt` gains `donorHasPhone` and `whatsappSentAt`.

### Files
- **Database:** `hope-erp/db/migrations/0051_receipt_whatsapp.sql` (applied to dev): `receipts.whatsapp_sent_at` and the audit label. `backend/src/db/schema.ts` regenerated.
- **Shared:** `packages/shared/src/receipts.ts`: `receiptWhatsappSendSchema`, `WHATSAPP_CAPTION_MAX`, `ReceiptWhatsappPreview`, `ReceiptWhatsappBlocker`, `ReceiptWhatsappSent`, an error catalogue comment, and the new `Receipt` fields.
- **Backend:**
  - `src/lib/whatsapp.ts` (new): the Whatix client, error mapping and `setWhatsappSender` for tests.
  - `src/config/env.ts`: `WHATSAPP_API_KEY` (also read as lower-case `whatsapp_api_key`) and `WHATSAPP_API_URL`.
  - `src/modules/donors/contacts.ts`: `whatsappNumber`, `displayPhone`.
  - `src/modules/receipts/{repository,service,controller,routes}.ts`.
- **Test stack:** `backend/scripts/e2e-api.ts` uses a fake WhatsApp service writing `front-end/e2e/.auth/whatsapp-outbox.jsonl`. Captions containing `e2e:limit`, `e2e:offline` or `e2e:failed` simulate those answers. The stack and `test/global-setup.ts` remove any real key.
- **Docs and settings:** `README.md` ("Receipts on WhatsApp"), `hope-erp/docs/02-backend.md` (env and routes), `03-database.md` (0051), `hope-erp/CLAUDE.md` (0001–0051), `.env.example`, `docker-compose.prod.yml`.

### Tests
- New:
  - `test/integration/receipt-whatsapp.test.ts` (8): preview full and masked, blockers, the send's content and audit, `sendId` replay, refusals, every Whatix answer, and permissions and scope;
  - `src/lib/whatsapp.test.ts` (5): the exact HTTP request, no Origin header, timeout, status and caching;
  - `src/modules/donors/contacts.test.ts` (4).
- Backend: **477 passed** (37 files), lint and typecheck clean. Shared: typecheck clean, 40 tests. Front-end typecheck still clean against the new contract.

### Not verified, and things to know
- **Whatix answers 403 "Forbidden" to this machine.** Claude checked with the read-only status call; no message was sent. Per the Whatix guide, 403 means the caller's IP address isn't on its allowed list (`EXTERNAL_API_ALLOWED_IPS`); a wrong key would give 401. Until the Whatix owner adds this machine's public IP (and the production server's later), the send window will say WhatsApp isn't set up correctly. No real WhatsApp message has been sent.
- Whatix limits: 100 different people a day by default (never above 1,000), 5 messages to one person a day, 20 requests a minute.
- The key sits in `.env` under the lower-case name `whatsapp_api_key`; the backend reads both spellings. On Linux servers, use `WHATSAPP_API_KEY`.

## 2026-12-16 — Send receipt PDFs on WhatsApp (FE-003)

**Implemented by Codex, from handoff `team/handoffs/FE-003-receipt-whatsapp.md`.**

### Behaviour
- Staff with receipt issue permission can open Send on WhatsApp from a receipt menu or the PDF-ready toast. Read-only views hide the action.
- The window shows the number as returned by the API, the PDF, an editable 1,024-character message, service availability and prior sends. Pending PDFs refresh automatically. Staff can send the PDF alone.
- Retries reuse the send ID when delivery may still be in progress. An unconfirmed send requires an explicit decision before sending again. The row shows the WhatsApp timestamp separately from email status.

### Files
- Updated the receipts API, hooks, URL state and grid under `front-end/src/features/receipts/`. Added `components/receipt-whatsapp-dialog.tsx` and its test, registered the dialog in `features/lazy-forms.ts` and added `components/icons/whatsapp-icon.tsx`.
- Added `front-end/e2e/receipt-whatsapp.spec.ts` and extended `03-screens.spec.ts`. Updated the front-end spec and handoff records.

### Tests
- Both front-end and shared typechecks and front-end lint passed. All 341 unit tests passed in 47 files, including 35 new cases. Playwright discovered 35 tests in 9 files.

### Not verified, and things to know
- Playwright stopped at launch with `spawn EPERM`. The fake outbox, 429 browser flow, accessibility scan and visual checks remain unverified. No real message was sent. The send window uses a file chip and keeps PDF preview in the existing receipt menu.

## 2026-12-16 — Receipt redesigned to the club's paper receipt

**Implemented by Claude Code (backend document template). No front-end change: the portal's preview shows the same HTML.**

### Behaviour
- **New receipt PDFs** copy the club's paper receipt, from the owner's sample `pdf_reciept/IMAGE.jpeg`:
  - the HOPE Club logo at the top left, and a faint watermark;
  - "Donation Receipt" underlined; the receipt number in red, the date in sky blue (dd/mm/yyyy);
  - a thank-you line: "Mr." or "Ms." from the donor's gender, the funded project(s), and "for the generous donation" when there is none;
  - bordered **Sponsor**, **Project** and **Payment Details** tables:
    - name, contact and WhatsApp number (the donor's phone), email, country name, city;
    - project title, type label, project code, deployment area or address;
    - amount with the currency in the label (2,000; the fraction only when it's not zero), payment method label, transaction reference, payment date;
    - empty cells print dashes, as on paper;
  - the queries contact (email and phone);
  - **Received By**: the donation's representative (owner's choice, 16 Dec 2026). A super admin's name is never printed; the issuer is used instead;
  - the club's **round stamp**, "Signature/Stamp", and a footer with the address and website.
- **Owner's choice:** receipt numbers stay `RCPT-YYYY-NNNNNN`.
- **Voided receipts:** a red notice under the number, and a large faint "VOID" across the page.
- The **portal's preview** shrinks the A4 page to fit its window, so there's no sideways scrolling (screen-only CSS; the PDF is unaffected).
- **Stays the same:** the PDF pipeline (HTML template → headless Chromium) and the stored file hash.
  - Claude chose not to use React-PDF: the HTML pipeline already makes the PDF and the preview from one template, handles tables, the watermark and fonts, and needs no new dependency.

### Files
- `backend/src/templates/receipt.html`: rewritten.
- `backend/src/templates/assets/hope-club-logo.png`: the app's logo, now the default document logo, used by the completion report too. `ORG_LOGO_FILE` still overrides it.
- `backend/src/templates/assets/hope-club-stamp.svg`: the stamp as a standalone file.
- `backend/src/modules/receipts/stamp.ts` (new): the stamp, redrawn as SVG from the sample. Its contact number follows `ORG_PHONE`.
- `backend/src/modules/receipts/document.ts`:
  - `receiptHtml` rebuilt;
  - new formatters: `formatSlashDate`, `formatReceiptAmount`, `formatReceiptPhone`, `countryName`, `sponsoredPhrase`;
  - `receiptStampDataUri`;
  - the logo falls back to the bundled asset.
- `backend/src/modules/receipts/repository.ts`: `documentData` adds the donor's gender and phone, the representative's name, and each project's type label, deployment area and address.
- `backend/src/lib/template.ts`: `templateAssetPath`.
- `backend/src/config/env.ts`:
  - `ORG_FULL_NAME`, `ORG_EMAIL`, `ORG_PHONE` and `ORG_WEBSITE`, defaulting to the paper receipt's values;
  - `ORG_ADDRESS` now defaults to the club's address.
- `backend/scripts/smoke-documents.ts`: sample data updated.
- Docs: `README.md`, `hope-erp/docs/02-backend.md`, `.env.example`, `docker-compose.prod.yml`.
- **Fix:** the earlier "Receipts on WhatsApp" README section had landed inside the Gmail notes; it was moved below them.
- A sample of the new PDF is at `pdf_reciept/new-receipt-sample.pdf`. It uses the paper sample's own details.

### Tests
- New: `src/modules/receipts/document.test.ts` (7) covers dates, amounts, phones, countries, the sponsored phrase, and the stamp's content and escaping.
- `test/integration/receipts.test.ts`: assertions moved to the new layout. They check the amount cell, country and city, the phone, Received By (the representative), the stamp, the VOID mark, and that donor-supplied text is still escaped.
- Backend: **484 passed** (38 files). Lint and typecheck are clean.
- **Visual check:** Claude rendered the new template beside the sample through the app's real PDF renderer and compared them. Text sizes, table columns, positions and colours match; the PDF is one A4 page with selectable text. A stress case also stays on one page: a long name and email, a foreign number, no project, no payment, voided.

### Not verified, and things to know
- The sample is US Letter size and the receipt is A4, so there is a little more space above the footer.
- Fonts: Times New Roman on Windows, Liberation Serif (same widths) in the production PDF worker image. The stamp uses Arial or Liberation Sans.
- Receipts issued earlier keep their stored PDFs; they were not regenerated (the file hash is tamper evidence). Their on-screen preview now shows the new layout.
- If `.env` sets `ORG_ADDRESS` to another value, that value prints in the footer.

## 2026-12-16 — Review of FE-003 (receipts on WhatsApp); follow-up FE-003b

**Review by Claude Code of Codex's FE-003.**

### Result
- **Accepted on review.** Front-end typecheck and lint are clean, 341 unit tests pass (47 files), and every acceptance criterion is covered by tests.
- **Full browser suite, run by Claude** (Codex still gets `spawn EPERM`): 27 passed, 3 failed, 5 did not run.
  - `receipt-whatsapp.spec.ts` **passed**. The fake outbox `front-end/e2e/.auth/whatsapp-outbox.jsonl` holds exactly one message: to `923007654321`, Codex's caption, `RCPT-2026-000002.pdf`.
  - The WhatsApp window's accessibility scan passed.
- **The failures are test lookups, not FE-003 defects:**
  - `02-workflow` receipt preview: **caused by Claude's receipt redesign** the same day. The donor's name is now printed twice (thank-you line and table), so `getByText(name)` matches 2 elements. The 5 later serial tests in `02` were skipped as a result.
  - `03-screens` record pages: a knock-on effect. No project had been created, so there was no row link to open.
  - `06-donor-portal` announcement: `getByText("Withdrawn")` matches the badge and the date cell "Withdrawn 16 Dec 2026". The announcements code didn't change, so the lookup was ambiguous all along.
  - The finance test account also uses all 5 of its sign-ins, so a retry would lock it.
- FE-003 set to "Changes requested". **Follow-up `team/handoffs/FE-003b-browser-test-fixes.md`.**

### Not verified
- No real WhatsApp message has been sent: Whatix still refuses this machine (403, IP not on its allowed list).

## 2026-12-16 — Receipt preview and announcement browser checks (FE-003b)

**Implemented by Codex, from handoff `team/handoffs/FE-003b-browser-test-fixes.md`.**

### Behaviour
- Browser tests now identify the receipt heading, sponsor name cell, numeric PKR amount and exact Withdrawn badge. The portal screens are unchanged.
- The donor-portal tests reuse one Manager Operations session for donation setup and announcements, reducing finance sign-ins from five to four.

### Files
- Updated `front-end/e2e/02-workflow.spec.ts`, `front-end/e2e/06-donor-portal.spec.ts` and the FE-003b handoff records.

### Tests
- Front-end typecheck and lint passed. All 341 unit tests passed in 47 files. A jsdom check found one match for each receipt assertion against the current HTML template. Playwright discovered 35 tests in 9 files.

### Not verified, and things to know
- The full Playwright run stopped before the first test with `spawn EPERM`. The serial workflow and the dependent project scan await a fresh browser run.

## 2026-12-16 — Receipts on WhatsApp accepted (review of FE-003b); release baseline before deployment

**Review by Claude Code of Codex's FE-003b; FE-003 and FE-003b accepted.**

### Result
- **Codex's FE-003b changes:** the receipt preview test looks up the donor's name in its table cell and checks the new amount format. The announcements test matches the "Withdrawn" badge exactly. Finance now signs in 4 times instead of 5, by sharing a staff session.
- **Checks re-run by Claude, the baseline for the first VPS deployment:**
  - Front end: typecheck and lint clean, **341 unit tests pass** (47 files).
  - **Full browser suite: all 35 pass in one run (3.3 minutes)**, including the WhatsApp send flow (with the fake WhatsApp service), the redesigned receipt preview and every accessibility scan.
  - Backend: typecheck and lint clean, **484 tests pass** (38 files). Shared: typecheck clean.
- **WhatsApp sending:** the owner confirmed on 16 Dec 2026 that it works from the VPS. The 403 seen from the development machine only meant that machine's address isn't on Whatix's allowed list.
- **Database decision (owner, 16 Dec 2026): stay on PostgreSQL.** The owner asked whether moving to SQLite would help with 2,000 users. Claude advised against it:
  - The database is not the bottleneck (load test: a small fraction of one core at 1,000 users).
  - SQLite allows only one write at a time across the database, with 5 processes writing.
  - The money and audit protections depend on PostgreSQL: limited database accounts, 16 audit and rule triggers, 19 row locks, exact decimal amounts, LISTEN/NOTIFY.
  - The switch would mean rewriting the migrations, functions and data layer.
- **Next:** deployment to the owner's Hostinger **KVM 8** VPS (8 vCPU, 32 GB), which already runs other apps on SQLite. PostgreSQL will be the first database server there. Claude is waiting for the owner's deployment procedure.

## 2026-12-16 — QR code for two-step setup (backend); handoffs FE-004 and FE-005; deployment reference

**Implemented by Claude Code.**

### Behaviour
- **Two-step setup now comes with a QR code.** `POST /auth/mfa/enroll` returns `qrCode` beside `secret` and `otpauthUrl`:
  - the same otpauth URL drawn as an SVG `data:` URI, dark navy on white;
  - it holds the secret, so like the secret it is only returned during setup, never stored or logged.
  - The portal's CSP already allows `data:` images. Nothing changes until Codex builds FE-004.
- **Handoff FE-004** (`team/handoffs/FE-004-mfa-qr-and-code-boxes.md`), the owner's request:
  - setup shows the QR code to scan, with the typed key one tap away;
  - the code is entered in six single-digit boxes (typing, backspace, paste, phone autofill);
  - the sixth digit submits by itself; a correct code goes to the dashboard, except at first setup, where the one-time recovery codes are still shown first;
  - "Use a recovery code instead" keeps recovery sign-in working;
  - the API still limits wrong codes to 10 per account per 15 minutes.
- **Handoff FE-005** (`team/handoffs/FE-005-new-version-notice.md`):
  - after a deployment, open tabs show "HOPE Club ERP was updated. Reload…" with Later and Reload;
  - the portal checks a new `/bff/version` route every 5 minutes while the tab is visible, plus on becoming visible and when back online;
  - nobody is signed out by a deployment;
  - Next's `deploymentId` is set from the build's `APP_VERSION`;
  - it follows the owner's reference app (`E:\Project_Management\apps\web\src\app\app-update.tsx`).
- **Deployment reference (owner, 16 Dec 2026):** follow the pipeline of `E:\Project_Management` (MileNVia, `pm.brandmatrix.net`), not Whatix:
  - a push to `main` runs GitHub Actions "Verify workspace" (about 10 minutes);
  - if every job passes, `promote` fast-forwards a `production` branch;
  - a systemd timer on the VPS deploys `production` within 2 minutes (`infra/hostinger/update.sh`);
  - host Nginx and certbot terminate TLS and forward to a loopback port (Whatix 8081, MileNVia 8082).

### Files
- `backend/package.json`: new dependencies `qrcode` 1.5.4 (MIT) and `@types/qrcode` (dev).
- `backend/src/modules/auth/service.ts`: `qrDataUri()`, plus `qrCode` in `enrollMfa`.
- `packages/shared/src/auth.ts`: `MfaEnrollResponse.qrCode`.
- `backend/test/integration/auth.test.ts`: the QR code is an SVG data URI and doesn't contain the secret as text.
- `hope-erp/docs/02-backend.md`: the route row.
- `team/handoffs/FE-004-…`, `FE-005-…` and the index.

### Tests
- Backend: 484 pass; lint and typecheck clean. Shared and front-end typecheck clean.
- A sample QR code was rendered and checked by eye.

## 2026-12-16 — QR setup and six-digit staff verification (FE-004)

**Implemented by Codex, from handoff `team/handoffs/FE-004-mfa-qr-and-code-boxes.md`.**

### Behaviour
- Staff can scan the QR code on a white tile or reveal the setup key, copy action and authenticator link. First setup still requires saving recovery codes.
- Six labelled boxes check the completed code once. Wrong attempts clear and refocus the boxes. A rate-limit response pauses verification for the server's wait. Returning users can switch to manual recovery-code sign-in.

### Files
- Added `front-end/src/components/ui/otp-input.tsx` and its tests. Updated `features/auth/components/mfa-flow.tsx` and `styles/globals.css` under `front-end/src/` and added MFA flow tests.
- Updated `front-end/e2e/helpers.ts`, `03-screens.spec.ts`, `staff-invite.spec.ts`, the front-end spec and FE-004 handoff records.

### Tests
- Front-end and shared typechecks and front-end lint passed. All 352 unit tests passed in 49 files. Playwright discovered 35 tests in 9 files.

### Not verified, and things to know
- The full browser run stopped at launch with `spawn EPERM`. The new axe and box-size checks, live sign-ins, QR scanning and native phone autofill await verification.
- The scan uses a newly invited account to protect seeded sign-in budgets. Screen-scan traces are disabled and MFA axe output omits raw HTML to protect the setup secret.

## 2026-12-16 — Git repository set up (not pushed yet); deployment decisions

**By Claude Code, on the owner's instruction.**

### Owner decisions (16 Dec 2026)
- **Address:** `https://hope.brandmatrix.net`.
- **Code:** GitHub `https://github.com/talhajaved024/HopeERP.git`, deployed via the `E:\Project_Management` pipeline:
  - a push to `main` runs the checks;
  - `production` moves only when every check passes;
  - a timer on the VPS deploys `production`.
- **Files** (receipts, reports, photos, videos, avatars) stay on the VPS disk for now, in their own folder, so they can be backed up directly.

### What was done
- `git init -b main` in `E:\Hope ERP`. **Nothing committed or pushed yet.**
  - The GitHub repository is **public** (checked through GitHub's API), so the first push waits for the owner: Claude recommends making it private.
  - The old `.github/workflows/ci.yml` must be replaced before the first push. Its deploy steps fail on purpose, and it pushes images to GHCR.
- `.gitignore` additions:
  - fixed the patterns that only matched at the root: `**/e2e/.auth/` (test accounts) and `**/load/.…` (load-test output);
  - now kept out: `pdf_reciept/` (real donor data), the security assessments (`SECURITY_*`, `security-audit*`, `Cybersecurity_Assessment_Report.*`, the prompt files, `rectification_*.pdf`), `RELATED DOCS/` and generated PDFs.
  - These files stay on disk; they just aren't published.
- `.gitattributes`: LF line endings for everything except `.ps1`, because the VPS runs the shell scripts and builds the images.
- Checked before staging: no private keys or tokens in the tree; `.env`, `backend/secrets/` and `front-end/e2e/.auth/` are not staged. 669 files are staged.
- `AGENTS.md` §7 and `team/README.md`: Codex never commits or pushes; Claude commits accepted work and pushes only with the owner's go-ahead; `app_context.md` stays the readable log.

## 2026-12-16 — Checked that no secret or sensitive file goes into git

**By Claude Code, at the owner's request ("make sure our env and other sensitive files aren't pushed").** Still nothing committed or pushed.

- **Secret values:** every real value in `.env` and every key file in `backend/secrets/` was compared with all 669 staged files, and only setting names were reported.
  - No real secret is in any of them: cookie secret, password pepper, field encryption key, JWT keys, seed password, Gmail user and app password, WhatsApp key, Google sign-in ID and secret, external-API key hash.
  - The only matches were local-development defaults that are meant to be in the examples: the localhost database URLs, the `hope-dev` storage keys, Mailpit, `admin@hopeclub.local`, "HOPE Club", and the paths of the JWT key files.
- **Ignored for sure:** `git check-ignore` confirms `.env`, `backend/secrets/`, `front-end/e2e/.auth/`, `pdf_reciept/`, the security reports and `RELATED DOCS/`.
- **A personal address** (the owner's Gmail, in two older entries of this log) was replaced with "the owner's own account". The other Gmail and Outlook addresses in the code are made-up examples (Ali Khan) used by tests.
- **Safety net:** a local pre-commit hook, `.git/hooks/pre-commit`, refuses any commit that adds a settings file, key, test-account file, the donor receipt folder or a security report, or that contains a private key or access token. It was tested: staging `.env` was refused, and `.env` was then unstaged. The same check goes into GitHub's checks with the new workflow.

## 2026-12-16 — Review of FE-004 (follow-up FE-004b); first super admin for production

**By Claude Code.**

### Review of FE-004 (two-step verification: QR code and digit boxes)
- **Accepted on review.** Front-end typecheck and lint clean, 352 unit tests pass (49 files).
- Browser suite: 29 passed, 3 failed, 3 did not run. Every staff sign-in in the suite went through the new digit boxes, and first-time setup found the QR code.
- **The three failures have one cause, not from FE-004:**
  - In dark theme, the bell's red count badge has white text at 3.67:1 contrast (`--danger-solid` in the dark block of `globals.css`), on 18 screens.
  - That failure made the serial file sign the super admin in again. It hit the 5-sign-ins limit, so the next two tests couldn't sign in.
- Follow-up **`team/handoffs/FE-004b-dark-badge-contrast.md`**; FE-004 set to "Changes requested".

### Production: an empty database and one super admin (owner's rule, 16 Dec 2026)
- **An empty database:** the migrations insert only reference data: roles, permissions, status labels, notification kinds, payment methods and the receipt counter. No users, donors, donations or projects, so a fresh production database starts empty.
- **The first super admin** is created during deployment from **an email and a password only**. Everyone else is invited from Users. They set up two-step verification at first sign-in by scanning the QR code.
  - `backend/src/modules/users/bootstrap.ts`: `createFirstSuperAdmin(email, password)` validates the email, applies the normal password rules (length, breached-password check) and refuses with 409 "A super admin already exists…" once any active super admin exists. The database's `users_guard_super_role` enforces the same.
  - `backend/scripts/create-super-admin.ts` is built as `dist/create-super-admin.js` and ships in the `api` image (`build.mjs` entry point):
    - the email is the only argument;
    - the password is read from standard input, so it never appears on a command line, in `.env`, in Docker's records or in shell history.
    - Locally: `npm run db:create-super-admin -w backend -- <email>`.
- Tests: new `backend/test/integration/bootstrap.test.ts` (3). It simulates a fresh installation, rejects a bad email or a weak password, creates the super admin with a password and no two-step setup yet, and refuses a second one.
- **Backend: 487 tests pass** (39 files); typecheck, lint and build clean.

## 2026-12-16 — Dark badge contrast (FE-004b)

**Implemented by Codex, from handoff `team/handoffs/FE-004b-dark-badge-contrast.md`.**

### Behaviour
- Staff and donor count badges and enabled danger buttons now have 5.83:1 white text contrast in both themes. Danger button hover computes to 5.00:1.

### Files
- Removed the dark override in `front-end/src/styles/globals.css` and updated the handoff records.

### Tests
- Front-end typecheck and lint passed. All 352 tests passed in 49 files. Checked the three consumers and calculated contrast from the CSS colours.

### Not verified, and things to know
- Browser axe confirmation awaits Claude's suite run.

## 2026-12-16 — New version notice (FE-005)

**Implemented by Codex, from handoff `team/handoffs/FE-005-new-version-notice.md`.**

### Behaviour
- Staff, donor and signed-out pages offer Later and Reload when a deployment changes the release or a lazy import fails. Later dismisses that release for the tab. The notice never initiates a reload on its own.
- Visible tabs check the portal on startup, reconnect, return to visibility and every five minutes with up to 30 seconds of jitter. Development builds skip checks. The version route never contacts the API.

### Files
- `front-end/Dockerfile`, `front-end/next.config.ts` and `front-end/src/app/bff/version/route.ts` carry and report the release ID.
- Under `front-end/src`, added `lib/app-version.ts` and `components/app-update.tsx`. Integrated the provider, layouts, staff and donor shells, standalone pages, error boundary and lazy imports for forms, overlays, charts and the map.
- Updated the as-built notes in `hope-erp/docs/01-frontend.md` and the handoff records.

### Tests
- Added 19 tests across `app-version.test.ts`, `app-update.test.tsx` and `bff/version/route.test.ts`. Front-end typecheck and lint passed. All 371 tests passed in 52 files.

### Not verified, and things to know
- Chromium launch failed with `spawn EPERM`. Desktop and 360 px visual checks in both themes and the browser suite remain pending. Tests simulated release changes. The VPS pipeline must pass `APP_VERSION` for release builds.

## 2026-12-16 — Production deployment pipeline for hope.brandmatrix.net; review of FE-004b and FE-005 (follow-up FE-005b)

**By Claude Code.** Nothing on the VPS yet: the files below are ready for the first installation. Not pushed yet.

### Review of FE-004b and FE-005
- **FE-004 and FE-004b accepted.** The dark-theme scan now passes; the badge contrast is 5.83:1.
- **FE-005 accepted on review.** Typecheck and lint clean, 371 unit tests pass (52 files).
- **Browser suite, twice: 32 passed, 3 failed.** Cause: FE-004 added `test.use({ trace: "off" })` to `e2e/03-screens.spec.ts` (correct, it keeps the QR secret out of traces). That gives the file its own worker, so Playwright now runs it **last**, after `receipt-whatsapp.spec.ts`. The receipt's menu then reads "Send on WhatsApp again", and the exact-name lookup at line 87 times out. The file's re-run `beforeAll` then hits the super admin's sign-in limit, causing the other two failures.
- Follow-up **`team/handoffs/FE-005b-screens-order.md`**: make that check order-independent and recount sign-ins. FE-005 is set to "Changes requested".
- GitHub received the owner's first push ("Hope ERP FIRST", 669 files, nothing sensitive). The old workflow failed at "npm audit signatures" and deployed nothing.

### Pipeline (owner's reference: `E:\Project_Management`)
- **`.github/workflows/verify.yml`** replaces `ci.yml` (removed: it pushed to GHCR and had deploy placeholders that failed on purpose). On every push it runs three jobs:
  - **verify:** a check that no settings file, key, test account, donor data or security report is committed; `npm ci`; `npm audit --omit=dev --audit-level=high`; lint; typecheck; unit and integration tests; both builds.
  - **e2e:** the full browser suite.
  - **deployment:** `deploy/hostinger/smoke.sh`.
  - On `main`, **promote** fast-forwards `production` once all three pass.
- **`deploy/hostinger/`** files:
  - **`compose.yaml`** (project `hope-erp`):
    - PostgreSQL 18 (pinned digest, data in `/opt/hope-erp/database`), with settings sized for a share of the KVM 8;
    - `migrate`;
    - **two lanes**, `api-a`+`portal-a` (127.0.0.1:8083) and `api-b`+`portal-b` (:8084);
    - `worker`; Valkey (password, 256 MB);
    - versitygw v1.11.0 over `/opt/hope-erp/files` (127.0.0.1:8085);
    - networks: `internal` (172.29.66.0/24, no route out: PostgreSQL and Valkey) and `ingress` (172.29.67.0/24).
    - Every app container runs read-only, with no capabilities, `no-new-privileges` and capped logs.
  - **`initdb/hope-erp-init.sh`** runs once, on an empty data folder: the roles with real passwords (psql variables), an **empty** `hope_erp`, `pg_stat_statements` and the bootstrap row.
  - **`update.sh`** (`/usr/local/sbin/hope-erp-update`, timer every 2 min) deploys `production`:
    1. build while the old version serves;
    2. `pg_dump` snapshot `backups/pre-<sha>-<time>.dump`;
    3. migrate;
    4. prepare storage;
    5. replace lane A and wait until `/bff/version` reports the new build, then lane B, then the worker;
    6. check through Nginx.
    - A failed lane stops the rollout, and the other lane keeps serving. The status file is `live|attempt <sha>`. The 10 newest snapshots are kept.
  - **`backup.sh`** (`hope-erp-backup`, 02:30 daily): a verified `pg_dump`; 14 days kept.
  - **`new-env.sh`**: a new `/opt/hope-erp/.env` with generated secrets (Ed25519 JWT keys, encryption key, database, Valkey and storage passwords). It refuses to overwrite an existing file.
  - **`hope-erp.nginx.conf`**: `hope.brandmatrix.net` → both lanes, with `proxy_next_upstream` so a restarting lane is skipped; `files.hope.brandmatrix.net` → file store (110 MB uploads). Query strings are left out of the logs.
  - The systemd units and timers.
- **Guide: `hope-erp/docs/deployment-hostinger.md`.** DNS (`hope` and `files.hope` → 72.62.248.232), read-only checks (ports, subnets, memory), folders, settings, Nginx and certbot, first start, super admin, timers, acceptance, operations, and a read-only deploy key for a private repository. `deployment-vps.md` is marked superseded.
- **Backend:**
  - `scripts/prepare-storage.ts` (`dist/prepare-storage.js`): creates the file bucket and its CORS rule on the self-hosted store, because production never creates buckets by itself.
  - `S3Storage` is now exported.
- **Libraries:** `package.json` overrides `unzipper` ^0.12.5 (exceljs) and `cross-spawn` ^7.1.2. `npm audit --omit=dev` now shows **no high or critical** advisories, down from 1 critical and 2 high; 5 moderate remain, in exceljs's zip writer.

### Checks
- **`deploy/hostinger/smoke.sh` passed on this machine** (Docker Desktop):
  - all four images build;
  - PostgreSQL initialises an empty database and 51 migrations apply, with 0 users;
  - the super admin is created from an email and a password on standard input, and a second is refused;
  - both lanes come up and answer `/bff/version` with the build's version;
  - only 127.0.0.1:8083/8084/8085 are published.
- First run found a race: the database health check passed against PostgreSQL's temporary socket-only setup server, so the migration connected during its restart. The health check now uses TCP.
- Backend: 487 tests. One run had an intermittent failure in `donations-payments.test.ts` (idempotent payment 409), which passed on re-run (26/26). Not caused by the library change; noted.
- In the smoke run the breached-password check couldn't reach the internet from the one-off container ("HIBP check unavailable; allowing password"). By design it allows the password then; check it on the VPS.

## 2026-12-16 — Browser scan order and sign-in counts (FE-005b)

**Implemented by Codex, from handoff `team/handoffs/FE-005b-screens-order.md`.**

### Behaviour
- The WhatsApp accessibility scan opens either the first-send or resend action. QR setup traces remain disabled.
- The donor phone scan now runs alongside and before permanent confirmation in the same file. Confirmation shares the Manager Operations session, reducing its count from five to four.

### Files
- `front-end/e2e/03-screens.spec.ts`, `06-donor-portal.spec.ts` and `donor-identity.spec.ts`, plus the handoff and index.

### Tests
- Front-end typecheck and lint passed. All 371 unit tests passed in 52 files. Playwright listed 35 tests in 9 files. Checked both menu labels and three negative cases.
- Super admin, Manager Operations and finance each use four sign-in attempts per clean run. All other accounts use three or fewer, including wrong-password attempts.

### Not verified, and things to know
- Claude will run the full browser suite. Counts come from the test code and assume no worker restart.

## 2026-12-16 — FE-005 and FE-005b accepted; release candidate for the first deployment

**Review by Claude Code.**

- Codex's FE-005b:
  - the WhatsApp accessibility check accepts "Send on WhatsApp" and "Send on WhatsApp again";
  - the donor phone scan no longer depends on file order;
  - traces stay off for the two-step screens;
  - Manager Operations signs in 4 times instead of 5, and every account now uses 4 or fewer.
- **Checks by Claude:**
  - root typecheck and lint clean;
  - front end 371 unit tests (52 files), backend 487 (39 files) and shared 40 all pass;
  - **full browser suite: all 35 pass in one run (4.3 minutes).**
- **FE-004, FE-004b, FE-005 and FE-005b accepted.** This version, with the pipeline and `deploy/hostinger/` from the previous entry, is committed and pushed to `main` as the first release for the VPS.

## 2026-12-16 — First green pipeline run; `production` created; DNS ready

- GitHub Actions **Verify** passed on `main` at `36f87b6`: verify, e2e, deployment and promote all succeeded (run 49803835760). **`production` now points to `36f87b6`**, the revision the VPS will install.
- DNS: `hope.brandmatrix.net` already pointed to the VPS (`72.62.248.232`). The owner added `files.hope.brandmatrix.net` → `72.62.248.232`, which Google's public DNS resolves.
- Next: the first installation on the VPS, following `hope-erp/docs/deployment-hostinger.md`, starting with step 3 (read-only checks).

## 2026-12-16 — First installation on the VPS: hope.brandmatrix.net is live (empty database)

**By the owner on the server, guided by Claude Code** (`hope-erp/docs/deployment-hostinger.md`, steps 3–6).

- **Step 3 (read-only checks):**
  - Docker Compose v5.8.0;
  - ports 8083–8085 free and no subnet overlap;
  - no existing site;
  - 8 vCPU, 31 GB memory (20 GB available), 332 GB free disk.
  - **No swap** on the server: optional, not added.
- **Step 4:** `/opt/hope-erp` created, `production` cloned, and `.env` generated on the server by `new-env.sh`. The owner added the Gmail, WhatsApp and Google values, and keeps a copy of the file in a password manager. The Google OAuth client now also allows `https://hope.brandmatrix.net/bff/donor-portal/auth/google/callback`.
- **Step 5:** Nginx site `/etc/nginx/conf.d/hope-erp.conf`, and a Let's Encrypt certificate for both names (expires 2027-03-16, renews automatically). Whatix and PM still answered 200.
- **Step 6, first start: failed, then fixed.**
  - Step 4 ran `git clone` under `umask 077`, so the code was readable by root only. PostgreSQL's container user couldn't read `/docker-entrypoint-initdb.d/` and kept restarting ("Permission denied", exit 2).
  - Fix on the server: the container removed, the half-initialised `database/` emptied (no data), `chmod -R u=rwX,go=rX repo`, then `hope-erp-update --retry`.
  - **Then healthy:**
    - images built in about 105 s;
    - snapshot `pre-36f87b65155e-20261216T163619Z.dump`;
    - 51 migrations applied to the empty database;
    - file bucket ready for `https://hope.brandmatrix.net`;
    - lane A, lane B and the worker healthy on `36f87b65155e`.
- **Checked from outside by Claude:**
  - `https://hope.brandmatrix.net/login` 200;
  - `/bff/version` returns `36f87b65155e`;
  - HSTS, CSP, `X-Frame-Options: DENY` and `nosniff` present;
  - `http://` redirects (301) to `https://`;
  - `files.hope.brandmatrix.net` answers 403 without a signed link.
- **Fix in the repository:** `update.sh` resets the code's permissions (`chmod -R u=rwX,go=rX repo`) after every checkout. The guide clones under `umask 022`. Only `.env`, `database/` and `backups/` stay root-only.
- **Next:** step 7 (super admin), step 8 (timers and first nightly backup), step 9 (acceptance).

## 2026-12-16 — VPS: super admin created, timers on, first automatic update

- **Step 7:** the owner created the first super admin on the server (email and a hidden password, via `dist/create-super-admin.js`).
- **Step 8:**
  - `hope-erp-update.timer` (2 minutes after the last run) and `hope-erp-backup.timer` (02:30) are enabled;
  - first backup `nightly-20261216.dump` (176 KB; files folder 16 KB).
- **First automatic update:** the timer's first run deployed `production` `0de5862` (the permission fix) by itself. `https://hope.brandmatrix.net/bff/version` now returns `0de5862f2441`.
- `systemctl list-timers` opens a pager on a narrow terminal. The guide's commands are fine; press `q` to leave it, or add `--no-pager`.
- **Next:** step 9, the owner's first sign-in (QR code and recovery codes) and the acceptance checks.

## 2026-12-16 — Deployment guide brought up to date with the first installation

**By Claude Code.** `hope-erp/docs/deployment-hostinger.md` now covers a from-scratch installation end to end, with everything learnt on 16 Dec:
- An installation record: revisions `36f87b6` then `0de5862`, and the server's measured size.
- **Step 0:** where DNS records go in hPanel, and the Name field takes only `files.hope`.
- **Step 4:**
  - why and how to keep `.env` in a password manager;
  - Google Cloud Console redirect URI, click by click;
  - the check covers `GOOGLE_CLIENT_SECRET`.
- **Step 6:** the expected output, and "don't re-run blindly, fix then `--retry`".
- **Step 7, rewritten:**
  - one line at a time, with a repeat-password check;
  - `APP_VERSION` read from the live portal;
  - `exit code` printed;
  - the leaked-password check explained;
  - a users query to confirm the account.

  On the day the first attempt failed silently: the password was on the breach list, and the account didn't exist. Sign-in then said "email or password is incorrect".
- **Step 8:** `--no-pager`, and how the first timer run deploys by itself.
- **Step 9:** wait for `Healthy`, and use the staff side.
- **New sections:**
  - **Troubleshooting:** PostgreSQL "Permission denied", the leftover broken container, `read` "not a valid identifier", the breached password, and the sign-in message;
  - **Rebuild on a new server from backups:** the saved `.env`, a dump and `files/`, then `pg_restore`, skipping step 7. Not rehearsed yet; marked so.
- **Operations:** the live version, the staff-accounts query and the timers.
- **Open items:** the public repository and a rehearsed restore added.

## 2026-12-16 — Docs brought in line with production

**By Claude Code**, after the owner asked whether every document is current. No code changed.
- **`README.md`:**
  - new "Production" section: the live address, push → checks → `production` → VPS, "add first, remove later" for database changes, and how the super admin was made;
  - database roles get their production passwords from `initdb`;
  - donor email confirmation now goes through Gmail;
  - the old guide is now labelled background only.
- **`hope-erp/docs/runbook.md`:** §3 and §6 open with the production way: automatic releases, revert to roll back, backups on the VPS.
- **`hope-erp/docs/02-backend.md`:** the one-off production scripts `dist/create-super-admin.js` and `dist/prepare-storage.js`.
- **`hope-erp/docs/04-build-plan.md`:**
  - M8.2 CI/CD ticked;
  - M8.3 notes the production backups, and that the off-server copy and restore rehearsal are still open;
  - a December list (team, donor identity, invitations, WhatsApp, QR code, update notice, production);
  - M9 notes Gmail as the interim provider and its daily limit.
- **`team/README.md`:** `deploy/` belongs to Claude.

## 2026-12-16 — Own password reset link (backend); handoff FE-006

**Owner's request:** an administrator can send a password reset link to their own email, from their own row in Users and from the Edit sheet.

- **Backend (`backend/src/modules/users/service.ts`, `resetUserPassword`):** on one's own account the request no longer signs everyone out at once, so the session it came from survives. The email reads "You asked for a link to change your password. You are still signed in…", with an "If you didn't ask for this, ignore this email" line.
  - Using the link still signs out every device, as every reset does.
  - Someone else's reset is unchanged: they are signed out at once.
  - The audit action is the same: `USER_PASSWORD_RESET_LINK_SENT`.
- **Who:** anyone with `users:manage`, for themselves as for others. This grants nothing new, because anyone can already email themselves a link with "Forgot password?".
- **Tests:** two in `users.test.ts`:
  - self: still signed in after sending; the email wording; audited; the link works and then signs this session out;
  - other: signed out at once.

  Backend: 489 tests in 39 files pass; typecheck and lint clean.
- **Handoff `team/handoffs/FE-006-own-password-reset-link.md` (Ready):**
  - the row menu offers it on your own row;
  - a "Password" section in the Edit sheet;
  - self wording in the confirmation and toast.

## 2026-12-16 — Send yourself a password reset email (FE-006)

**Implemented by Codex, from handoff `team/handoffs/FE-006-own-password-reset-link.md`.**

### Behaviour
- Users offers Send password reset email in the row menu and Edit sheet for active accounts with accepted invitations. A self-request keeps the session until the new password is chosen. A colleague is signed out immediately.
- The dialog uses the address on file. Sending preserves the open sheet and unsaved fields. Pending, expired and inactive accounts have no reset action.

### Files
- Under `front-end/src/features/users/components/`, updated `users-view.tsx`, `edit-user-sheet.tsx`, `reset-password-dialog.tsx` and `users-view.test.tsx`.
- Updated `front-end/e2e/staff-invite.spec.ts`, `hope-erp/docs/01-frontend.md` and the handoff records.

### Tests
- Eight new MSW cases cover the two entry points, recipient-specific copy, draft preservation, eligibility and API errors. All 379 front-end tests passed in 52 files. Front-end and shared typechecks and front-end lint passed.
- Playwright listed 35 tests in 9 files. Manager Operations now requests a link and reloads Users in the existing invitation test without another sign-in.

### Not verified, and things to know
- Chromium launch returned `spawn EPERM`. Visual checks and the full browser run remain pending with Claude. No API or dependency changes.

## 2026-12-16 — FE-006 accepted (own password reset link)

**Review by Claude Code.**
- Codex's changes:
  - the ⋯ menu offers "Send password reset email" on every active account, your own included;
  - the Edit sheet has a "Password" section for active accounts whose invitation is accepted;
  - the confirmation and toast are worded for oneself;
  - the Edit sheet stays open.
- **Checks:**
  - root typecheck and lint clean;
  - front-end 379 unit tests (52 files);
  - backend 489;
  - **full browser suite 35/35 (5.9 minutes)**, including the new step: Manager Operations sends themselves the link and stays signed in, with no extra sign-in.
- **FE-006 accepted.**

## 2026-12-16 — Rule: only the owner pushes

The owner's rule: **Claude never pushes to GitHub.** Claude commits accepted work locally and reports it; the owner pushes. Updated in `AGENTS.md` §7, `team/README.md` and `README.md` (Production). Codex still never commits.

## 2026-12-16 — Front-end session close (Codex)

- The owner confirmed acceptance. All 12 handoffs through FE-006, including follow-ups, are accepted. No front-end handoff remains open.
- Claude's FE-006 review confirmed 379 front-end unit tests in 52 files and 35 of 35 browser tests. This resolves the pending browser run in my implementation entry. The self-reset check passed without an extra sign-in.
- Updated `front-end/AGENTS.md` with the local version route, sign-in budget, MFA trace precautions and test ordering. Updated the testing notes in `hope-erp/docs/01-frontend.md`.
- Next session, check `team/handoffs/README.md` and newer entries here. Codex leaves changes in the working tree. Claude commits accepted work locally. Only the owner pushes to `main`, which deploys after checks pass.

## 2026-12-21 — Project managers add and update, never remove (API; screens in FE-007)

**Implemented by Claude Code.** Owner's request: project managers contribute data, so they add and update donors, donations, payments, projects and reports, "but cannot remove any data".

### Owner's decisions
- **Payments:** the date, Paid Via and Transaction ID can be corrected, not the amount. A wrong amount is still reversed.
- **Allocations:** a project manager assigns and increases, and never lowers one.

### Behaviour
- Project managers got `donors:write`, `donations:write`, `payments:write` and `allocations:write`. They already had projects and reports.
- **Removing is now a permission of its own, `records:remove`.** It is needed, with the write permission, to remove a donor, a beneficiary, a project photo or a photo/video shared with a donor. Super admin, Manager Operations and Finance have it, so nothing changes for them.
- **Project managers lose something they had:** removing project photos and beneficiaries.
- Lowering an allocation needs `allocations:reduce` (same three roles).
- New `PATCH /v1/payments/:id` corrects a payment, for everyone with `payments:write`. Refused when the payment is reversed or the donation has an active receipt. An `amount` in the request is refused, not ignored. Old and new values are in the audit log.
- Unchanged: project managers don't reverse payments, or issue or void receipts.
- `donors:write` also brings setup codes and donor link requests, for the donors they added.

### Files
- Migration `0052_project_manager_adds_and_updates.sql` (permissions, grants, descriptions; no table change). Applied to the development database.
- `packages/shared/src/constants.ts`, `packages/shared/src/donations.ts` (`paymentUpdateSchema`).
- `backend/src/modules/payments/*`, `allocations/{controller,service}.ts`, and the DELETE routes of `donors`, `beneficiaries`, `images`, `donation-media`.
- Docs: `README.md`, `02-backend.md`, `03-database.md`, `04-build-plan.md`, `hope-erp/CLAUDE.md`. Handoff `team/handoffs/FE-007-project-manager-adds-and-updates.md`.

### Tests
- New `backend/test/integration/project-manager.test.ts` (11 tests): the full flow as a project manager, every removal refused, and the payment correction rules. Seven test files that treated the project manager as "not allowed" were updated.
- `announcements.test.ts` failed when run on its own: it counted donor accounts left behind by another file. It now links its own donors.
- Backend 500, shared 40, front-end 379 unit tests pass; typecheck and lint clean. The backend suite was run in four parallel parts (`vitest run --shard=n/4`), each with its own database.

### Not verified, and things to know
- The browser suite was not run: no screen has changed yet. Until FE-007 is built, project managers would still see Remove buttons that the API refuses.
- **Own records:** Finance doesn't see donations a project manager records, so Finance can't issue their receipts unless the Finance role is set to all records (Admin → Roles). Owner to decide.
- While a release is installed, the old copy runs for a moment with the new grants, and it would let a project manager remove donors and shared photos. The same applies if the app is rolled back without reverting the grants.
- Noticed, not changed: Announcements shows "read by" out of accounts linked to a donor record, although accounts not linked yet also see announcements.

## 2026-12-21 — Project managers issue receipts (API; screens in FE-007)

**Implemented by Claude Code.** Owner's request: "The Project Manager also be able to issue receipts of its projects to its donors." This changes the previous entry, which left receipts out.

- **Behaviour:** project managers got `receipts:issue`: issue, preview, download, email and WhatsApp, and the receipts export. It covers the donations their role sees: the ones they recorded, while the role is on own records. Someone else's receipt answers "not found".
- **Choices made:** the donation doesn't have to be assigned to a project first. Voiding stays with super admin, Manager Operations and Finance, because project managers remove nothing.
- **Files:** migration `0053_project_manager_issues_receipts.sql` (a grant and the role description; no code change). FE-007 was updated while Codex was already working on it; the sections that changed are the receipts decision (§2), §3, §4.3, §4.5, §4.6, AC2, AC6 and AC8. Docs: `README.md`, `02-backend.md`, `03-database.md`, `04-build-plan.md`, `hope-erp/CLAUDE.md`.
- **Tests:** one new test in `project-manager.test.ts` (every receipt action on their own donation, none on someone else's); `rbac`, `receipts`, `insights` and `security-sweep` updated. Backend 501 pass; typecheck and lint clean.
- **Things to know:** with own records, Finance and Manager Operations don't see a project manager's donations. Until Finance is set to all records (Admin → Roles), only a super admin can void a receipt a project manager issued by mistake, or reverse the payment.
- **Not verified:** the browser suite was not run (no screen has changed yet), and no real email or WhatsApp message was sent.

## 2026-12-21 — Finance sees all records

**Implemented by Claude Code.** Owner's decision: "Finance should see all the records." It settles the open question in the two entries above: Finance can now void a project manager's receipt and reverse their payment.

- **Behaviour:** Finance sees every donation, payment, receipt and allocation, and every donor's email and phone. As for any role on all records, this is not view-only: Finance can also edit or remove any donor and edit any donation. It does not open other users' portals (that needs `users:manage`). Manager Operations, project managers and viewers stay on their own records.
- **Files:** migration `0054_finance_sees_all_records.sql` (one setting; no code change). A super admin can still change it in Admin → Roles. The migration itself writes no audit entry. Docs: `README.md`, `03-database.md`, `hope-erp/CLAUDE.md`.
- **Tests:** a new test that Finance corrects a project manager's receipt and payment. `data-scope.test.ts` switches Finance to own records to test the rules; `receipt-whatsapp.test.ts` uses a project manager as the person who can't see a record. Shared helper `restoreDefaultScopes`. Backend 502 pass; typecheck and lint clean.
- **Not verified:** the browser suite was not run; it runs with the FE-007 review. The front-end test data (`front-end/src/test/lookups.ts`) still lists Finance as own records; it affects no screen.

## 2026-12-21 — Project managers can edit records and issue receipts (FE-007)

**Implemented by Codex, from handoff `team/handoffs/FE-007-project-manager-adds-and-updates.md`.**

### Behaviour
- The Donations grid and detail page offer Edit. Staff can correct a payment's date, Paid Via and Transaction ID until a receipt is issued. The amount stays fixed. The project page lets staff change an allocation by entering its new total.
- Project managers can issue and send receipts for donations they can see. They can increase allocations. They cannot lower them, remove records, reverse payments or void receipts. The portal checks the session permissions and hides write actions during read-only impersonation.

### Files
- Under `front-end/src/features/`, changed the donor list and detail, donation grid, detail and media card, project detail, beneficiaries, gallery, Payments and Receipts. Added `edit-donation-sheet.tsx`, `correct-payment-dialog.tsx` and `change-allocation-dialog.tsx` through `lazy-forms.ts`. New and Edit donation share `donation-fields.tsx`. Updated the payment and allocation clients and payment hooks.
- Updated `front-end/src/test/lookups.ts`, `hope-erp/docs/01-frontend.md`, the handoff and the index.

### Tests
- `front-end/src/features/project-manager.test.tsx` adds 22 MSW tests. All 401 tests in 53 files passed. Front-end and shared typechecks and front-end lint passed.
- `front-end/e2e/02-workflow.spec.ts` reuses the project manager sign-in through issuing the receipt. `03-screens.spec.ts` scans all three forms. The final Playwright run passed 36/36 in 3.8 minutes on the disposable stack.
- The production build passed. `npm run test:perf -w front-end` failed the 170 kB initial JavaScript budget on all 11 routes (309–349.9 kB). Local LCP was 44–112 ms and CLS was 0–0.001, both within budget. The build plan already records a bundle-size issue. No same-build baseline was measured to isolate this change.

### Not verified, and things to know
- Reviewed screenshots of the three forms in light and dark at 1280 and 360 px. Tests used disposable data and fake senders. No live receipt delivery was attempted.
- The Finance lookup fixture now reflects migration 0054. The Payments dialog adapts the current API message for staff who cannot void receipts. A distinct conflict code would avoid depending on its wording.
- Fixed an issue found during browser checks. The Issue receipt picker could offer a different donor's donation while loading. Updated `donations/hooks/use-donations.ts` and `receipts/components/receipt-dialogs.tsx` to wait for the donor and discard the previous list. Added a delayed-response test. `receipt-whatsapp.spec.ts` selects the intended donation by ID. `06-donor-portal.spec.ts` checks the reduced-motion sign-in panel after one paint.

## 2026-12-21 — FE-007 accepted (project managers add, update and issue receipts)

**Review by Claude Code.** Every acceptance criterion is met.
- **Read:** the whole diff. The new actions check permission codes only, and removal needs `records:remove` as well as the write permission in all five places.
- **Checks, run again by Claude:** root typecheck and lint clean; front-end 401 unit tests (53 files); **full browser suite 36/36 (4.8 minutes)**. Backend 502 (run for migration `0054`; no backend change since).
- **Tried separately:** Edit donation while the campaign list is still loading, with and without a campaign and with and without a change (8 cases). It sends exactly what changed. The temporary test was not kept.
- **Codex's extra fix accepted:** the Issue receipt picker could offer another donor's donation while the new donor's list loaded, so a receipt could be issued for the wrong donation. This was already in the live version.
- **Open, not blocking:**
  - Codex asked for a separate error code for "this donation has an active receipt". For now the payment dialog matches the API's sentence "Void the receipt first, then correct the payment."; changing that sentence means changing the dialog too.
  - The JavaScript size budget (170 kB) is exceeded on all 11 measured pages (309–350 kB, Codex's measurement). How much of it this change added was not measured.
- **Not verified:** no real email or WhatsApp message was sent. Claude did not look at the screens by eye; Codex checked screenshots of the three new forms.

## 2026-12-21 — Project types belong to a project (API; screens in FE-008)

**Implemented by Claude Code.** Owner's request: the project is the parent and the project type is its child, linked in Admin → Lookups. Owner's decision: a project that has no types is saved without one.

### Behaviour
- Each type belongs to one project name. Two projects may each have a type with the same name.
- A new project takes one of its own types, required when it has any. The API enforces it, using the same shared rule the form will use (`projectTypesFor`).
- The check runs only when a project's title or type changes, so a project can still be edited after its type was moved or switched off. Titles that aren't in the list keep accepting any type.
- Types can be moved to another project, not unlinked. Order counts within a project.
- **Existing types:** those whose name starts with "Water" were linked to Water. Any other type stays "not linked" and isn't offered until an administrator links it. What the live list holds was not checked.
- **Fixed: the Project Type on receipts was blank.** The receipt looked the type up by its code, but projects store its name. Receipts already issued keep the PDF they were issued with.

### Files
- Migration `0055_project_types_belong_to_projects.sql`, applied to the development database.
- `packages/shared/src/{admin-lookups,lookups,projects,donor-portal}.ts`; `backend/src/modules/lookups/{admin,catalog}.ts`, `projects/{service,repository}.ts`, `receipts/repository.ts`, `templates/completion-report.html`.
- Three one-line changes in `front-end/` so it compiles (`project-form-sheet.tsx` and two test fixtures).
- Docs: `README.md`, `02-backend.md`, `03-database.md`, `04-build-plan.md`, `hope-erp/CLAUDE.md`. Handoff `team/handoffs/FE-008-project-types-under-projects.md`.

### Tests
- Eight new tests in `sheet-lookups.test.ts`. Backend 510, front-end 401 and shared 40 pass; typecheck and lint clean.

### Not verified, and things to know
- **Not to be pushed before FE-008 is accepted.** Adding a type from today's Lookups screen is refused, because it doesn't send a project, and the browser test that does so fails. The browser suite was not run.
- The FE-007 release can go out first, on its own: it ends at commit `1b1fcda`.

## 2026-12-21 — Manage project types under their project names (FE-008)

**Implemented by Codex, from handoff `team/handoffs/FE-008-project-types-under-projects.md`.**

### Behaviour
- Admin → Lookups now has Projects, Paid Via and Source. Old Project Type links open Projects. Each project expands to show its types. Administrators can add, rename, move, reorder and switch types on or off. “Not linked yet” lists the types still needing a project.
- The project form offers the selected title’s types. It selects the only choice, requires a choice when there are several and saves without a type when there are none. Editing other fields preserves the saved type, even if it was moved or switched off.
- Staff and donors see no empty type label or stray separator when a project has no type.

### Files
- Lookup data and lazy loading in `front-end/src/components/shell/lookups-context.tsx` and `front-end/src/features/lazy-forms.ts`.
- In `front-end/src/features/lookups/components/`, changed `lookups-view.tsx` and `lookups-view.test.tsx`. Added `project-groups.tsx` and `project-type-dialog.tsx`.
- In `front-end/src/features/projects/components/`, changed `project-form-sheet.tsx`, `project-board.tsx` and `project-detail-view.tsx`. Added `project-form-sheet.test.tsx`.
- Missing type display in `front-end/src/features/donations/components/new-donation-sheet.tsx` and `front-end/src/features/donor-portal/components/donor-parts.tsx`.
- Browser and performance checks in `front-end/e2e/02-workflow.spec.ts`, `front-end/e2e/03-screens.spec.ts` and `front-end/perf/budgets.spec.ts`.
- `hope-erp/docs/01-frontend.md`, `app_context.md`, `team/handoffs/FE-008-project-types-under-projects.md` and `team/handoffs/README.md`.

### Tests
- Added 15 unit tests covering lookup actions, read-only access, form choices, submitted values and display of projects with no type. All 416 tests in 54 files passed. Both front-end and shared typechecks passed, as did front-end lint.
- All 37 browser tests passed, including a project manager using a type the administrator just added. Checked the Projects tab and Edit type dialog with axe and inspected screenshots in light and dark at 1280 and 360 px.

### Not verified, and things to know
- Used the disposable browser stack and test fixtures. The map test uses a MapLibre stub. No live records were checked or changed.
- Reordering uses separate updates for the two positions. A partial failure can leave tied positions. The screen reloads the server order after an error.
- The separate performance check failed the 170 kB JavaScript budget on all 12 routes. Lookups measured 317.9 kB. All routes passed the paint and layout shift checks. Per-route results are in the handoff.

## 2026-12-21 — FE-008 accepted (project types under their projects)

**Reviewed by Claude Code.** No changes were needed to Codex's work.

- **Ready for the owner to push.** This replaces the "not to be pushed before FE-008 is accepted" note above. A push also releases FE-007 and migrations `0052`–`0055`.
- **Checks run in the review:** front-end 416 unit tests, 37 of 37 browser tests, typecheck and lint pass. The backend has not changed since its 510 tests passed.
- **After the release:** an administrator opens Admin → Lookups → Projects and links anything under "Not linked yet". The live list was not checked.
- **Known, not blocking:** moving an entry up or down saves two positions one after the other, so a failure in between can leave two entries with the same position. The screen reloads the saved order, and the next move repairs it. The JavaScript size budget is still exceeded on every measured page, as before.
- **Not verified:** Claude did not look at the new screens by eye; Codex inspected screenshots in light and dark at desktop and phone width.

## 2026-12-21 — Vendors (API; screens in FE-009)

**Implemented by Claude Code.** Owner's request: a Vendor tab where the Super Admin and Manager Operations add vendors, and a vendor dropdown on projects, never visible to donors. Owner's decisions: only managers see CNIC images, phone and bank details; the vendor is optional on a project; name and phone are the minimum.

### Behaviour
- Each vendor gets an ID from its own series, `VN-000001` onwards.
- New permission `vendors:manage` for the Super Admin and Manager Operations. Other staff get a vendor's name and ID only.
- A project can have one vendor, chosen from those that are switched on. It can be changed or removed.
- Vendors are switched off, never deleted. A project keeps a vendor that is switched off later.
- Phone, account title and account number are stored encrypted, also in the audit history. The bank's name is not.
- Images are checked and re-encoded when the vendor is saved, which removes hidden data such as location. Links to them stop working after five minutes.
- Opening a vendor's record is written to the audit log. The vendor list shows phone numbers and pictures and is not recorded, as with donors.

### Files
- Migration `0056_vendors.sql`, applied to the development database.
- `packages/shared/src/vendors.ts` (new), `projects.ts`, `constants.ts`; `backend/src/modules/vendors/` (new), `projects/{service,repository}.ts`, `routes.ts`, generated `db/`.
- `backend/scripts/e2e-api.ts`: vendor uploads read back as a plain picture on the browser-test stack.
- One test fixture in `front-end/`. Docs: `README.md`, `02-backend.md`, `03-database.md`, `04-build-plan.md`, `hope-erp/CLAUDE.md`. Handoff `team/handoffs/FE-009-vendors.md`.

### Tests
- Ten new tests in `vendors.test.ts`, including that a donor's portal and completion report contain nothing about the vendor. Backend 520, front-end 416, shared 40 and browser 37 of 37 pass; typecheck and lint clean.

### Not verified, and things to know
- Images were tested with in-memory storage, not the real storage server.
- Safe to release before FE-009: today's screens keep working, there is just no Vendors screen yet.
- Two vendors may have the same phone number; nothing checks for duplicates.

## 2026-12-21 — Vendors and project assignments (FE-009)

**Implemented by Codex, from handoff `team/handoffs/FE-009-vendors.md`.**

### Behaviour
- Staff with `vendors:manage` can open Vendors after Projects or with `g v`. They can search by name or ID, filter by status, see missing details and open each vendor’s projects.
- Name and phone are enough to save a vendor. Managers can add or replace a picture and either side of the CNIC, fill in bank details, copy the account number and switch the vendor off or back on. Images upload on Save. A validation error keeps completed uploads for the next attempt.
- Project staff can select, change or remove an optional vendor by name and ID. An existing assignment survives switching a vendor off. If the picker cannot load, the project can still be saved with its assignment intact. Only managers can open the linked record. Donor screens are unchanged.

### Files
- Routes in `front-end/src/app/(portal)/vendors/` — `access.ts`, `page.tsx`, `loading.tsx`, `[id]/page.tsx` and `[id]/loading.tsx`.
- Navigation and lazy loading in `front-end/src/components/shell/nav.ts`, `front-end/src/proxy.ts` and `front-end/src/features/lazy-forms.ts`.
- Vendor requests, filtering and refresh in `front-end/src/features/vendors/` — `api.ts`, `search-params.ts` and `use-vendors.ts`.
- In `front-end/src/features/vendors/components/` — `vendors-view.tsx`, `vendor-detail-view.tsx`, `vendor-form-sheet.tsx`, `vendor-picture.tsx`, `vendor-labels.tsx` and `vendors.test.tsx`.
- In `front-end/src/features/projects/components/` — `project-vendor-field.tsx`, `project-form-sheet.tsx`, `project-form-sheet.test.tsx` and `project-detail-view.tsx`.
- Browser coverage in `front-end/e2e/` — `01-auth.spec.ts`, `02-workflow.spec.ts`, `03-screens.spec.ts` and `vendor-images.ts`. Also added the directory to `front-end/perf/budgets.spec.ts`.
- `hope-erp/docs/01-frontend.md`, `app_context.md`, `team/handoffs/FE-009-vendors.md` and `team/handoffs/README.md`.

### Tests
- Added 16 unit tests covering permissions, private search, paging, field errors, image retries and renewal, record updates, vendor selection and donor privacy. All 432 tests in 55 files passed. Front-end and shared typechecks and front-end lint passed.
- All 39 browser tests passed. Manager Operations uploaded three synthetic images. A project manager chose that vendor and saw the saved name and ID. The new vendor screens and dialogs passed axe. Inspected all six views at 1280 and 360 px in both themes.

### Not verified, and things to know
- The browser suite used the disposable stack with mocked image storage. A physical phone camera and live storage were not tested. No development records were created.
- Hovering does not load an audited record. Refreshing an open vendor to renew private image links makes another audited request.
- The existing Change role unit test reported a disabled pointer once and passed on the full rerun without a change.
- The separate performance test failed the 170 kB JavaScript budget on all 13 measured routes. Vendors measured 338.7 kB. All routes passed the paint and layout shift checks. The handoff lists the results by route.

## 2026-12-21 — FE-009 accepted (Vendors), with two audit fixes in the API

**Reviewed by Claude Code.** No changes were needed to Codex's work.

- **Fixed: one visit, one audit entry.** The open vendor page reloads every few minutes for fresh image links, and each reload was logged as another opening. The same person opening the same vendor from the same address is now logged once per 30 minutes (`recordVisit` in `backend/src/modules/audit/reads.ts`). Donors, donations and other records are logged as before.
- **Fixed: unchanged details no longer look changed.** Saving a vendor encrypted the phone and account details again even when they were the same, so the audit log showed them as changed (`backend/src/modules/vendors/service.ts`).
- **Checks run in the review:** backend 521 tests (one new, one extended), front-end 432, browser 37 existing and 2 new tests (39 of 39), typecheck and lint pass. The browser run started before the two fixes; the backend tests cover them.
- **Ready for the owner to push.** A push releases FE-007, FE-008, FE-009 and migrations `0052`–`0056`.
- **Not verified:** the real storage server and a phone's camera. After the release, add one vendor with CNIC images and check that they open. Claude did not look at the screens by eye; Codex inspected screenshots in both themes at desktop and phone width.

## 2026-12-21 — Project serials as in the club's Excel files (API); handoff FE-010

**Owner's decision:** use the `FH01178-026` series now, by project type, with the donor count going up as donors are attached. `FHF-00-0178-2026-Q4` may replace it in the near future; it is written down in `hope-erp/docs/project-serials.md` and not built.

### Behaviour
- H-Full and H-Half projects get `FH…`, M-Full and M-Half `FM…`, Solar `FS…`. Each of the three counts on its own. The donor count starts at `00` and goes up when a new donor's donation is allocated to the project.
- The counts continue from the owner's Excel file: last used H 183, M 1060, Solar 50, so the next are `FH00184-026`, `FM001061-026` and `FS0051-026`. An administrator can raise them, never below a number already in use. Three typing mistakes in the file were left out: `FM012519-026` (tab Ali por South Punjab, rows 241 and 242), `FM016776-026` (Sindh, row 140) and `FS01120-026` (Shakkher, row 93).
- Full can become Half and back. A project cannot leave its series. Other types and existing projects keep `HP-…` codes.
- Searching for a serial from an older receipt finds the project, whatever its donor count is now.
- Completion reports of these projects are numbered without the donor count (`CR-FH-178-2026`), so the number stays the same.

### Files
- `hope-erp/db/migrations/0057_project_serials.sql` and `0058_project_serial_start.sql`, `packages/shared/src/project-serials.ts`, `backend/src/modules/projects/{series,service,repository}.ts`, `backend/src/modules/reports/service.ts`, `backend/src/modules/lookups/{admin,catalog}.ts`.
- Handoff `team/handoffs/FE-010-project-serials.md`. Three front-end test fixtures got the new `serialSeries` field.

### Tests
- `backend/test/integration/project-serials.test.ts` (12) and one report number test. All pass: backend 534, front-end 432, shared 40, typecheck and lint.

### Not verified, and things to know
- Nothing changes after a release until the new types are linked to a project in Admin → Lookups. If more projects are added to Excel first, raise the numbers before the first project is added here (screen in FE-010).
- If production already has a type named "Solar" linked to a project, it joins the FS series at once, and new Solar projects get FS serials.
- The projects in the Excel file were only read for their numbers. None were imported.
- The donor count is part of the serial, so a donor who sees the serial also sees how many donors the project has, not who they are.

## 2026-12-21 — New Donation: Project, then Project Type (API); handoff FE-011

**Owner's request:** in New Donation, choosing a Project fills a second dropdown with that project's types only. **Owner's decision:** staff then pick one of the open projects of that type by its serial, or leave it for later.

### Behaviour
- A donation remembers the project name and type it was given for. A type is required when the project has types, and must be one of them.
- Choosing the project record too allocates the whole donation to it, as before. It must have the chosen project name and type.
- The choice can be corrected later. Correcting it moves no money. The donations export has a new column, "Given for".
- The projects list can be filtered by exact title and by "still open", so the form can ask for the matching projects only. Today's form offers only the first page of projects; FE-011 fixes that.

### Files
- `hope-erp/db/migrations/0059_donation_project_choice.sql`, `packages/shared/src/{donations,projects}.ts`, `backend/src/modules/donations/{service,repository}.ts`, `backend/src/modules/projects/repository.ts`, `backend/src/modules/exports/service.ts`.
- Handoff `team/handoffs/FE-011-donation-project-type.md`. One front-end test fixture got the new fields.

### Tests
- `backend/test/integration/donation-project-choice.test.ts` (5). All pass: backend 539, front-end 432, shared 40, browser 39, typecheck and lint.

### Not verified, and things to know
- Safe to release before FE-011: today's form keeps working and sends neither field.
- Allocating a donation to a project of another type on the Allocations screen is still allowed.

## 2026-12-21 — VPS: WhatsApp sending refused; two settings corrected

**By the owner on the server, guided by Claude Code.** No code was changed.

- **Seen:** sending a test receipt answered "The WhatsApp service refused this server." Nothing was sent.
- **Cause 1, the address (403):** Whatix allowed only the server's public address. Hope ERP's containers reach it from their own Docker network. `172.29.67.0/24` was added to `EXTERNAL_API_ALLOWED_IPS` in `/opt/whatix/.env`.
- **Cause 2, the key (401):** `WHATSAPP_API_KEY` in `/opt/hope-erp/.env` had the right length but the wrong value. It was replaced with the key Whatix accepts, checked by fingerprint.
- **Result:** the status call from the `api-a` container answers 200, ready, 100 people left today.
- **Correction:** the note of 16 Dec that sending works from the VPS did not cover the installed app, which could not send until today.
- **Docs:** `hope-erp/docs/deployment-hostinger.md`, "WhatsApp is refused".
- **Confirmed by the owner:** a test receipt was sent to WhatsApp from the live site.
- **Not verified:** that the second API copy (`api-b`) also has the new key.

## 2026-12-21 — Project serials in Lookups (FE-010)

**Implemented by Codex, from handoff `team/handoffs/FE-010-project-serials.md`.**

### Behaviour
- Admin → Lookups → Projects shows the last number and next serial for FH, FM and FS. Set number saves a whole number and shows the server’s next serial immediately.
- New types follow the name suggestion until the administrator chooses a series or None. Existing types display the saved series. Changing a series affects projects added later.
- After allocation, the project code refreshes wherever staff use it, including the map and search results. Links and selections use the project ID.

### Files
- Lookups in `front-end/src/features/lookups/` — `api.ts`, `components/lookups-view.tsx`, `components/lookups-view.test.tsx`, `components/project-serials.tsx`, `components/project-groups.tsx`, `components/project-type-dialog.tsx`.
- Projects in `front-end/src/features/projects/` — `components/project-map.tsx`, `components/project-form-sheet.test.tsx`, `invalidate-project-codes.ts`, `invalidate-project-codes.test.tsx`.
- Under `front-end/src/features/` — `allocations/components/split-dialog.tsx`, `allocations/hooks/use-allocations.ts`, `donations/hooks/use-donations.ts`, `vendors/api.ts`. Also `front-end/src/components/shell/command-palette.tsx`.
- `front-end/e2e/02-workflow.spec.ts`, `front-end/e2e/03-screens.spec.ts`, `hope-erp/docs/01-frontend.md`, `team/handoffs/FE-010-project-serials.md`, `team/handoffs/README.md` and `app_context.md`.

### Tests
- Added seven tests for settings, suggestions, access, field errors and code refreshes. Front-end and shared typechecks and front-end lint passed. All 439 unit tests in 56 files passed.
- All 40 browser tests passed. The new test sets FH, adds H-Full, creates a project, attaches a donation and verifies the higher donor count at the same project URL. Axe and visual checks covered both themes at 1280 and 360 px.

### Not verified, and things to know
- Used the disposable stack. No development counts or records were changed. The allocation toast identifies the project by title so it does not show the previous code.
- The new allocation changed which audit entry was newest. The audit test now opens Finance’s row explicitly.
- Follow-up during the combined performance check for FE-010 and FE-011. Moved Set number into `front-end/src/features/lookups/components/set-number.tsx` and registered it in `front-end/src/features/lazy-forms.ts` so the Projects tab loads the dialog on demand. The final browser run also checks the project breadcrumb at 360 px.

## 2026-12-21 — Choosing a project and type on a donation (FE-011)

**Implemented by Codex, from handoff `team/handoffs/FE-011-donation-project-type.md`.**

### Behaviour
- New donation offers Project and the types linked to it. One type selects itself. Staff can save the choice without allocating or, with allocation permission, search by serial and apply the full amount to one open project in the donation currency.
- The picker pages matching projects and starts at “Decide later”. Changing the name, type or currency clears the serial. Review shows the choice.
- Edit donation can correct the name and type without moving money. A switched-off choice remains visible and is omitted from unrelated updates. The record and Allocate show “Given for”. Matching projects appear first in Allocate and other eligible projects remain available.

### Files
- In `front-end/src/features/donations/components/` — `donation-project-fields.tsx`, `donation-project-fields.test.tsx`, `donation-project-picker.tsx`, `new-donation-sheet.tsx`, `edit-donation-sheet.tsx`, `donation-detail-view.tsx`.
- In `front-end/src/features/` — `projects/api.ts`, `projects/hooks/use-matching-projects.ts`, `projects/components/project-form-sheet.test.tsx`, `allocations/components/split-dialog.tsx` and `project-manager.test.tsx`.
- `front-end/e2e/02-workflow.spec.ts`, `front-end/e2e/03-screens.spec.ts`, `hope-erp/docs/01-frontend.md`, `team/handoffs/FE-011-donation-project-type.md`, `team/handoffs/README.md` and `app_context.md`.

### Tests
- Added eight unit tests covering dependent fields, search, pagination, currency, permission, 422 errors and edits. Both typechecks, front-end lint and all 447 unit tests in 57 files passed.
- All 42 browser tests passed. The workflow checks both saving paths and the higher donor count. Axe covers the form step, open picker, Edit donation and Allocate in both themes at 1280 and 360 px. Inspected screenshots of the step, picker and edit sheet.

### Not verified, and things to know
- Used only the disposable stack. MSW supplied the second project page and field errors. The browser used real API responses and a single matching project.
- The extra performance test still fails the existing 170 kB JavaScript budget on all 13 routes (308.7–350.8 kB). Paint and layout shift passed. Loading Set number on demand reduced Lookups from 332.7 to 318.8 kB. The FE-011 report lists the final figures by route.

## 2026-12-21 — No duplicate records (API); handoff FE-012

**Owner's decision:** protect projects and vendors like donations, one vendor per phone number, and ask before saving a donation or payment that may already be recorded. A warning when two people edit the same record comes next.

### Behaviour
- **Projects and vendors:** the same form sent twice, or several times at once, makes one record. A project sent twice uses one serial number. A used key with other details or from someone else is refused.
- **Vendors:** a phone number belongs to one vendor, however it is written. The message names the vendor that has it. Switched-off vendors keep their number.
- **Donations:** the form can ask the API to stop when the donor already has a donation of the same amount, currency and date. The answer gives the record number only, because the reader may not be allowed to see that donation.
- **Payments:** the same for an equal amount and date on one donation, when no Transaction ID was entered. Reversed payments don't count.
- These two questions work even when two people save at the same moment.

### Files
- `hope-erp/db/migrations/0060_no_duplicate_records.sql`, `backend/src/lib/{once,problem,dates}.ts`, `backend/src/middleware/validate.ts`, `backend/src/modules/{projects,vendors,donations,payments,donors}/`, `packages/shared/src/{constants,donations}.ts`.
- Handoff `team/handoffs/FE-012-no-duplicate-records.md`.

### Tests
- `backend/test/integration/no-duplicates.test.ts` (11). All pass: backend 550, shared 40, typecheck of all three parts, backend lint.

### Not verified, and things to know
- Only the vendor phone rule works at once. The rest needs the forms in FE-012. Today's forms keep working unchanged.
- Today's portal was checked against this API and the next entry's, on a clean copy of the commit without Codex's unfinished work: browser tests 39 of 39, front-end unit tests 432.

## 2026-12-21 — Two people editing one record (API); handoff FE-013

**Owner's decision:** the second person is told, instead of overwriting the first.

### Behaviour
- Donors, donations, payments, projects and vendors have a revision number that goes up with each edit. The form sends the number it was opened with. If the record changed since, nothing is saved and the API says so.
- Recording a payment, allocating a donation or a change in a serial's donor count does not count as an edit, so it causes no false warnings.
- The number is left out of the audit history.

### Files
- `hope-erp/db/migrations/0061_record_revisions.sql`, `packages/shared/src/{common,constants,donors,donations,projects,vendors}.ts`, `backend/src/lib/problem.ts`, `backend/src/modules/{donors,donations,payments,projects,vendors}/`.
- Handoff `team/handoffs/FE-013-edit-conflicts.md`.

### Tests
- `backend/test/integration/edit-conflicts.test.ts` (8). All pass: backend 558, shared 40, typecheck of all three parts, backend lint.

### Not verified, and things to know
- Nobody is warned until the forms send the number (FE-013). Until then the last save wins, as before.
- Not covered: allocation amounts, users, lookups, announcements, campaigns and beneficiaries.

## 2026-12-21 — FE-010 (project serials) and FE-011 (donation project and type) accepted

**Reviewed by Claude Code.** All acceptance criteria are met. No changes were needed to Codex's work.

- Checked by reading all the code and running the checks on the reviewed version alone, without the FE-012 work Codex had already started: front-end unit tests 447, browser tests 42 of 42, typecheck and lint clean.
- **One small fix goes into FE-013:** when Project Type is missing, move the cursor to it. Today the error shows but can be off-screen on a phone.
- **Before staff use serials:** choose the day serials stop being given out in Excel, check the last numbers in Admin → Lookups → Projects against the file (FH 183, FM 1060 and FS 50 on 21 Dec), then add the five types under their projects.
- The JavaScript size budget is still exceeded on all 13 screens. It was before this work too, and stays on the backlog.

## 2026-12-21 — Save once and confirm possible duplicates (FE-012)

**Implemented by Codex, from handoff `team/handoffs/FE-012-no-duplicate-records.md`.**

### Behaviour
- New project and Add vendor keep a single key while open. If a save succeeded but the answer was lost, retrying can recover the same record. A changed draft with a used key stays open with the server message, and the list refreshes.
- New donation and Record payment request a duplicate check. When the API finds a match, Go back keeps the draft and Save anyway sends it with the original key. Vendor phone conflicts appear beside Phone.

### Files
- In `front-end/src/features/` — `create-once.test.tsx`, `use-duplicate-warning.tsx`, `project-manager.test.tsx`, `projects/api.ts`, `projects/hooks/use-projects.ts`, `projects/components/project-form-sheet.tsx`.
- Also in `front-end/src/features/` — `vendors/api.ts`, `vendors/components/vendor-form-sheet.tsx`, `vendors/components/vendors.test.tsx`, `donations/components/new-donation-sheet.tsx`, `donations/components/donation-project-fields.test.tsx`, `payments/components/record-payment-dialog.tsx`.
- `front-end/e2e/02-workflow.spec.ts`, `front-end/e2e/03-screens.spec.ts`, `hope-erp/docs/01-frontend.md`, `team/handoffs/FE-012-no-duplicate-records.md` and `app_context.md`.

### Tests
- Front-end and shared typechecks and front-end lint passed. All 453 unit tests in 58 files passed. Six new tests check retries, form reopening, phone conflicts and confirmation requests.
- All 44 browser tests passed. The workflow verifies real replays after lost responses and duplicate donation and payment confirmation. Axe and screenshot checks covered the warning in both themes at 1280 and 360 px.

### Not verified, and things to know
- All records were created on the disposable stack. Unit tests supplied the vendor phone and changed-key conflicts. The API decides when a duplicate is possible.

## 2026-12-21 — Review conflicting edits before saving (FE-013)

**Implemented by Codex, from handoff `team/handoffs/FE-013-edit-conflicts.md`.**

### Behaviour
- Editing a donor, donation, payment, project or vendor checks the revision that filled the form. A background refresh cannot advance the revision of an open draft.
- If a colleague saved first, the alert offers Load the latest details. This keeps the operator’s edits, refreshes untouched values and shows “Now:” beside differing fields. The operator reviews the draft and saves again.
- New donation and Edit donation move focus to Project Type when a required type is missing. Moving project cards and switching vendors on or off continue to work without a revision check.

### Files
- Shared form handling in `front-end/src/components/ui/form.tsx` and `front-end/src/features/use-edit-conflict.tsx`.
- In `front-end/src/features/donations/components/` — `donation-fields.tsx`, `donation-project-fields.tsx`, `donation-project-fields.test.tsx`, `new-donation-sheet.tsx` and `edit-donation-sheet.tsx`.
- In `front-end/src/features/` — `donors/components/donor-form-sheet.tsx`, `payments/components/correct-payment-dialog.tsx`, `project-manager.test.tsx`, `projects/components/project-form-sheet.tsx`, `projects/components/project-form-sheet.test.tsx` and `projects/components/project-vendor-field.tsx`.
- In `front-end/src/features/vendors/components/` — `vendor-form-sheet.tsx`, `vendor-picture.tsx` and `vendors.test.tsx`.
- `front-end/e2e/02-workflow.spec.ts`, `front-end/e2e/03-screens.spec.ts`, `hope-erp/docs/01-frontend.md`, `team/handoffs/FE-013-edit-conflicts.md` and `app_context.md`.

### Tests
- Both typechecks and front-end lint passed. All 459 unit tests in 58 files passed, including conflict handling on all five forms, a background refetch, missing revisions and both Project Type focus checks.
- All 46 browser tests passed. Two staff edited one project. The workflow also saved edits after allocation and payment activity. Axe and screenshot checks covered the warning and refreshed draft in both themes at 1280 and 360 px.

### Not verified, and things to know
- The project and its dependent type stay together when edited. Payment reloads use the donation’s payment list. Browser checks used the disposable stack. No manual screen reader session.

## 2026-12-21 — FE-012 (no duplicate records) and FE-013 (edit conflicts) accepted

**Reviewed by Claude Code.** All acceptance criteria are met. No changes were needed to Codex's work.

- Checked by reading all the code and with a full run of our own, during which no file changed: front-end unit tests 459, browser tests 46 of 46, typecheck and lint clean. The API has not changed since its own full run (558 tests).
- Staff now see the questions and messages described in the two API entries above.
- Not checked: a real screen reader.

## 2026-12-21 — GitHub's check failed on the project serial tests: each test file now has its own database

- **What happened:** after the push, 8 serial tests failed on GitHub, so nothing was deployed. The app was not at fault. All backend test files shared one database, and `images-reports.test.ts` stores a project with serial number 700178. On GitHub it ran before `project-serials.test.ts`, which expects no serial to be in use yet. On our computer the files run in another, remembered order, so it never showed.
- **Fix:** `backend/test/setup.ts` gives every test file its own copy of the migrated database and deletes it afterwards. The order of the files no longer matters. No app code changed.
- **Checked:** the same 8 failures reproduced by changing the order of the two files. With the fix, that order passes, and so do all 558 backend tests in a shuffled order.

## 2026-12-22 — Documentation checked against the code and corrected

**Implemented by Claude Code, at the owner's request.** Documents only: no code, database or setting changed.

- **Runbook** (`hope-erp/docs/runbook.md`): sections 1–6 now describe the real production server instead of the earlier hosting plan. The administrator guide (section 9) is rewritten: invitations and emailed resets instead of temporary passwords, today's roles and who sees which records, lookups, serials, vendors, donor setup codes, announcements, and the "already recorded" and "was changed" messages.
- **For Codex:** `AGENTS.md` no longer says the system isn't live. `front-end/AGENTS.md` has the missing screens and the rules for `Idempotency-Key`, `warnIfDuplicate` and `expectedRevision`.
- **Specs:** `02-backend.md` (duplicate and edit checks, project choice on donations, Finance sees all, modules, what was never built), `03-database.md` (migrations to `0061`, a broken table repaired and put in order), `01-frontend.md` (missing screens, what was never built), `04-build-plan.md` (finished items, email after go-live).
- **Client overview** (`client-overview.md`): describes today's system, and "Before go-live" became "Since go-live". The measured load and security figures keep their November dates.
- Smaller corrections in `README.md`, `opus_test_guide.md`, `deployment-hostinger.md`, `hope-erp/CLAUDE.md`, `hope-erp/README.md` and the two `hope-erp/apps/*/CLAUDE.md`.
- **Left as written, because they are dated records:** earlier entries in this log, the accepted handoffs, the load and test reports, the superseded `deployment-vps.md`, and the security audit files.

### Checked
- Routes, permissions, role scopes, settings, migrations, portal pages, menu wording, CI and the server layout were compared with the code. Tables, code blocks and links in every tracked Markdown file were checked by script.

### Not verified, and things to know
- No tests were run, because no code changed. The commands in the runbook were not run on the server. The bodies of the 19 handoffs were not reread.
- The PDFs were not regenerated: `HOPE-ERP_8_Client_Overview.pdf` needs `npm run docs:pdf` before it is given to anyone.
- `docs/HOPE-ERP_Production_Database_Settings` (HTML and PDF) describes the earlier hosting plan, not the live server. It holds placeholders only, no real passwords.
- The GitHub repository can still be opened by anyone (checked today). Making it private is an open item in `deployment-hostinger.md`.

## 2026-12-22 — Donation form for donors and payment proofs: API

**Implemented by Claude Code, at the owner's request.** API and database only. The screens are handoffs FE-014 (payment proofs in the app) and FE-015 (public form, staff links, Donor submissions), so users see nothing new yet, except that Finance and Project Manager get a bell.

### The owner's decisions
- Staff check every form before anything is recorded. A registered donor is greeted by a partly hidden name. Each staff member has one link. The proof file is required from donors and optional for staff.

### Behaviour
- **Links:** each staff member who records donors and donations can have one link. A new one replaces the old. A link stops when it is switched off, or when its owner is deactivated or loses that permission.
- **Phone check:** the number is recognised with or without the country code (0300…, 300…, +92…, 0092…). The answer is only "registered" and a name like "Ahmed K.". Tries are limited per address and per link.
- **Submissions:** a sent form waits, with contacts encrypted, and its link's owner is notified. Accept records donor (when new), donation, payment and proof in one step, in the owner's name. The number is checked again at that moment, so a donor is never added twice. Reject records nothing.
- **Staff choose** when several old records share the number, or when only the email address is known. A likely duplicate donation is asked about, and a Transaction ID already used is refused, as on the staff forms.
- **Payment proofs:** image or PDF, up to 10 MB and 10 per donation, on a new donation or later. Images are re-encoded. PDFs with scripts or attached files are refused. Only staff who may see the donation can open a proof, and that is recorded in the audit log. Donors don't see proofs.

### Files
- `hope-erp/db/migrations/0062_donation_form.sql`, `packages/shared/src/donation-form.ts`, `backend/src/modules/donation-form/`, `backend/src/modules/donation-proofs/`; donation and donor saving can now run inside another transaction (`insertDonation`, `insertDonor`).
- In `front-end/`, only what the change needed: the new status labels in `src/test/lookups.ts`, and two lines in `e2e/05-notifications.spec.ts`.

### Tests
- 30 new integration tests in `donation-form.test.ts`, including closed links, wrong roles, other people's records, the same number typed six ways, two forms accepted at once, a form sent twice, and fake or active files.
- The whole backend suite was run once: 587 of 588 passed. The one failure was a test that said Finance has no bell; it was corrected and its file passes. Front-end unit tests: 458 of 459 on a busy machine; the remaining test, about editing a user, passed when run alone.
- Upload, check and removal were also tried on the real local file store, with a PDF and an image.

### Not verified, and things to know
- No screen exists yet. The 46 existing browser tests pass on the new API; none of them covers the new feature.
- The check on a clean copy, as GitHub does it, has not been run. It comes before the push, once the screens are in.
- The PDF check reads plain text only. It is not a virus scan, and scripts hidden in compressed parts of a PDF are not found.
- Rejected submissions and their proof files are kept. No rule for deleting them has been decided.
- A stranger with a link can still learn whether a phone number belongs to a donor, and see the partly hidden name. The limits slow this down; they don't prevent it.
- The migration is applied to the development database.

## 2026-12-22 — Reference number, donor-portal donations, 90-day clean-up: API

**Implemented by Claude Code, at the owner's request.** API and database only, on top of the entry above. The screens are in handoffs FE-015 (updated) and FE-016 (new, donor portal).

### Behaviour
- **Reference No. is required** on what donors send: the number printed on their payment slip. It becomes the payment's Transaction ID. A number that is already on a payment, or on a form that is still waiting, is refused when the method or the amount is the same too. Spaces, dashes and capital letters make no difference. Two different banks can give the same number, so another method with another amount is accepted. After a rejection or a reversed payment the number can be used again. Staff forms are unchanged: optional there.
- **When staff accept**, they are also asked if a colleague recorded the same reference number in the meantime.
- **A donor signed in to the donor portal can send a donation**, with proof and reference number but no personal details. It waits for the same check by staff. It goes to the staff member who added the donor. If there is none, or that person can no longer record donations, only roles that see all records see it, and it belongs to whoever accepts it. The donor sees their waiting and rejected ones, without the staff note.
- **Rejected submissions are deleted 90 days after the decision** (owner's decision), with their proof file. The database refuses to delete any other submission. The audit log is kept for good, so it no longer copies what a donor typed on a submission.

### Files
- Migrations `0063_donor_submissions.sql` and `0064_payment_reference_index.sql`; `backend/src/modules/donation-form/` (new `references.ts`), donor portal routes, the maintenance jobs; `packages/shared/src/donation-form.ts`.

### Tests
- Backend 594, front-end unit tests 459, all passing. `donation-form.test.ts` now has 36 tests.

### Not verified, and things to know
- The browser tests were not run again after this entry's changes. No screen has changed.
- Nightly backups are kept for 14 days, so a deleted submission can still be in a backup for that long.
- Both migrations are applied to the development database.

## 2026-12-22 — Payment proofs on staff donations (FE-014)

**Implemented by Codex, from handoff `team/handoffs/FE-014-payment-proofs.md`.**

### Behaviour
- Staff can attach an optional bank slip or screenshot on the Payment step of New donation. The field accepts an image or PDF up to 10 MB, shows progress and lets staff retry without losing the draft.
- In staff lists, an amount with a paperclip opens the proofs. Staff can move between files, see who supplied each one and when, enlarge a picture or open either type in another tab.
- The donation page lists proofs separately from media shared with donors. Staff with `donations:write` can add proofs up to the limit of ten. Removing one requires `records:remove` as well and asks for confirmation. The donor portal does not display proofs.

### Files
- Under `front-end/src/features/payment-proofs/` — `proof-upload.tsx`, `proof-trigger.tsx`, `proof-viewer.tsx`, `use-donation-proofs.ts`, `payment-proofs-card.tsx`, `add-proof-dialog.tsx` and `payment-proofs.test.tsx`.
- Under `front-end/src/features/donations/` — `api.ts`, `components/new-donation-sheet.tsx`, `components/donations-view.tsx`, `components/donation-table.tsx` and `components/donation-detail-view.tsx`.
- Under `front-end/` — `src/components/data-table.tsx`, `src/features/lazy-forms.ts`, `src/features/project-manager.test.tsx`, `e2e/02-workflow.spec.ts` and `e2e/03-screens.spec.ts`.
- Updated the as-built notes in `hope-erp/docs/01-frontend.md` and the Codex report in `team/handoffs/FE-014-payment-proofs.md`.

### Tests
- Front-end and shared typechecks and front-end lint passed. All 472 unit tests passed with six workers after intermittent failures in existing tests. The 13 new tests cover file checks, uploads, retries, refused saves, duplicate confirmation, viewing and permissions.
- All 47 browser tests passed, including Finance recording a PDF and adding a picture, keyboard focus and axe scans at 360 and 1280 px in both themes. Three focused checks also passed in installed Chrome, including the inline PDF viewer and both new tabs.

### Not verified, and things to know
- Browser tests used the disposable stack with synthetic files and intercepted uploads. I reviewed screenshots at both widths and in both themes. I did not test live storage, a physical phone or a screen reader.
- The new checks exposed invalid definition-list markup and a page overflow on donation detail. I fixed both and added a width check.
- The production build passed, but the performance test failed the existing 170 kB initial JavaScript budget on all 13 routes (310.5–351.2 kB). All passed the local paint and layout-shift checks. Per-route results are in the FE-014 report.

## 2026-12-22 — FE-014 (payment proofs) accepted

**Reviewed by Claude Code.**

- All eight acceptance criteria are met. Checked by reading all the changed code, running the checks and looking at a sample of the test screenshots at 1280 and 360 px in both themes.
- Front-end unit tests 472 of 472, browser tests 47 of 47, typecheck and lint clean.
- **One correction, moved to the start of FE-015:** on a device that can't show a PDF inside a page, the viewer's hint to open it in a new tab can turn into "Couldn't display this payment proof" after 30 seconds. Open in a new tab stays available meanwhile.
- **Not checked:** the production build, live storage, or a real phone. The first screens were already over the 170 kB JavaScript budget; FE-014 adds about 1 kB to Donations (Codex's measurement).

## 2026-12-22 — Virus scan for uploaded PDFs

**Implemented by Claude Code, at the owner's request.** It goes live together with the donation form.

### Behaviour
- Every PDF payment proof is scanned by ClamAV on our own server before it is stored: from the public form, the donor portal and staff. An infected file is refused with a message at the upload field and deleted; the server log names what was found.
- **Protected (encrypted) PDFs are refused**, also ones that open without a password, because the scanner reports them all. The message asks for a screenshot instead.
- **While the scanner is down no PDF is accepted.** The message says to try again or send a picture. Images still work: they are drawn again as new pictures and not scanned.
- Development doesn't scan unless `CLAMAV_URL` is set in `.env` (`docker compose --profile scan up -d clamav`). Production refuses to start without `CLAMAV_URL`; the server's `compose.yaml` sets it.

### Files
- `backend/src/lib/virus-scan.ts`, `backend/scripts/check-scanner.ts`, `backend/src/modules/donation-proofs/files.ts`, `backend/src/config/env.ts`; the `clamav` service in `deploy/hostinger/compose.yaml` and `docker-compose.yml`; `deploy/hostinger/smoke.sh`.

### On the server
- Nothing to install: the release starts the scanner itself, during its migration step. It uses about 1 GB of memory, and about 2 GB for half a minute when new signatures load (limit 3 GB). It looks for new signatures every 6 hours. It can't reach the database, and gets no secrets.
- If the scanner's image can't be downloaded, the release stops and the previous version keeps serving.

### Tests
- Against the real scanner: the standard test file was found on its own and inside a compressed PDF stream, which the earlier text check can't see. A 10 MB PDF took 2.3 seconds. Scans went on while new signatures loaded.
- On a clean copy of the last commit plus this change: backend 607 tests, lint, typecheck and dependency audit pass, and the server layout starts with the scanner working (`smoke.sh`).

### Not verified, and things to know
- Not run on the live server. The browser tests were not run again; they don't use the scanner.
- No scanner finds everything. The other protections stay: scripts and attachments refused, files served only to signed-in staff.

## 2026-12-22 — Public donation form and Donor submissions (FE-015)

**Implemented by Codex, from handoff `team/handoffs/FE-015-donation-form.md`.**

### Behaviour
- Staff can create, copy, share, replace or switch off their own donation link in Donor submissions. The link works without signing in. A paused phone number check greets a registered donor with the name the API supplies, if any. New donors give their details.
- Donors enter a donation, payment, Reference No. and proof, then review and send. A used reference returns to its field without losing the draft. A retry keeps the same submission key. The thank-you page explains the staff check and links to donor sign-in.
- Staff can filter submissions, open a proof from an amount and review it beside the details. The page identifies donor account submissions and explains unassigned records. Staff resolve phone or email matches before accepting and can follow the link to the donation. Rejection allows a private note. The dialog explains the 90-day retention period.
- On all three proof forms, a scanner outage shows the API message at the upload field and keeps the file available for another save. A refused file loses its upload key and must be replaced. The other fields stay intact. Devices without inline PDF support get the new-tab link without a frame or a timeout.

### Files
- Public form in `front-end/src/app/give/[token]/page.tsx`, `src/features/donation-form/`, `src/proxy.ts` and `src/lib/bff-client.ts`. Shared donation, payment and review steps are in `gift-steps.tsx`.
- Staff pages in `front-end/src/app/(portal)/donations/submissions/` and `src/features/submissions/`. Updated navigation, shortcuts, command palette and scope hints under `src/components/`, plus `features/lazy-forms.ts` and `features/use-duplicate-warning.tsx`.
- Proof handling in `front-end/src/features/payment-proofs/` and `donations/components/new-donation-sheet.tsx`. Updated `front-end/e2e/01-auth.spec.ts`, `02-workflow.spec.ts`, `03-screens.spec.ts`, `hope-erp/docs/01-frontend.md` and the FE-015 report.

### Tests
- All 496 front-end unit tests passed, including 24 new tests. Mock API responses cover scanner outages in all three forms and replacement of rejected files.
- Front-end and shared typechecks and front-end lint passed. The expanded access checks and the public workflow passed again after the final changes.
- All 48 browser tests passed, including a project manager accepting a new donor’s submission, opening its proof and a second submission by the same donor after correcting a duplicate reference. Axe covered the form steps and both staff pages at 1280 and 360 px in both themes.

### Not verified, and things to know
- Browser tests used disposable data and intercepted uploads. No live storage, real scanner, physical phone, screen reader or WhatsApp delivery was tested by Codex.
- Sending from the donor portal remains FE-016. Only the staff view of those submissions is included here.
- Production build passed. The 170 kB JavaScript budget is still exceeded on all 13 existing routes. The public form measured 281.9 kB, the list 340.9 kB and detail 321.6 kB. Paint and layout shift passed on all 16 routes.

## 2026-12-22 — FE-015 (donation form and Donor submissions) accepted

**Reviewed by Claude Code.**

- All 12 acceptance criteria are met. Checked by reading the application code and the new browser test, running the checks, and looking at a sample of screenshots of the form and the staff screens on desktop and phone.
- On a clean copy: front-end unit tests 496 of 496, typecheck, lint and the production build pass.
- **Browser tests:** 46 of 48 passed in the full run. The vendor screens test and the impersonation test (keyboard shortcut `g p`) failed once and both passed when run again. That run was about twice as slow as usual, so a busy computer is the likely cause, not proven. If either fails on GitHub, look at it again.
- **One small correction, moved to the start of FE-016:** the calendar icon of date fields is almost invisible in the dark theme.
- **Not checked:** a real phone, live storage, and the form together with the real virus scanner. The public form loads 282 kB of JavaScript, over the 170 kB budget like the other screens (Codex's measurement).

## 2026-12-22 — Donors can record a donation from their account (FE-016)

**Implemented by Codex, from handoff `team/handoffs/FE-016-donor-portal-donation.md`.**

### Behaviour
- Linked donors choose **Record a donation** on `/my`. They enter the donation and payment, attach proof, review and send. The form uses their donor account and skips the phone and personal details steps.
- A duplicate Reference No. takes the donor back to the number. If PDF scanning is unavailable, the message appears at Payment proof and the same upload can be sent again. A refused file needs replacing. Other entries stay in the form.
- **Back to my donations** shows waiting and rejected submissions above confirmed donations. These entries do not open or affect totals. Staff notes stay private. Returning to the tab refreshes both lists and totals after a staff decision.
- The calendar icon on date fields is visible in both themes.

### Files
- In `front-end/src/`, updated `styles/globals.css`, `app/(donor)/my/page.tsx` and added `app/(donor)/my/donations/new/{page,loading}.tsx`.
- Donor reads and writes in `lib/donor-auth.ts`, `lib/donor-client.ts`, `lib/donor-routes.ts` and `features/donor-portal/api.ts`. Added `donor-donation-form.tsx`, `donor-refresh.tsx` and `donor-submissions.tsx` under `features/donor-portal/components/`.
- Updated `hope-erp/docs/01-frontend.md` and the FE-016 report.

### Tests
- Front-end and shared typechecks and front-end lint passed. All 505 unit tests passed, including nine new tests in `donor-donation-form.test.tsx` and `donor-gate.test.tsx`.
- All 49 browser tests passed. `front-end/e2e/03-screens.spec.ts` covers duplicate references, acceptance, rejection and refreshed totals. `06-donor-portal.spec.ts` checks unlinked access. Both use `helpers.ts`.
- Checked the public Payment date and staff project Start date before building the portal form. Reviewed portal screenshots and ran axe in light and dark at 360 and 1280 px.

### Not verified, and things to know
- Browser tests used disposable data and intercepted uploads. Unit tests simulated scanner replies. No physical phone, screen reader, live storage or live virus scanner was used.
- Production build passed. The separate 170 kB JavaScript budget failed on the 13 existing routes. Donor home measured 298.1 kB and the new form 304.9 kB. All 15 routes passed local paint and layout-shift checks.

## 2026-12-22 — FE-016 accepted; the donation form feature is complete (FE-014 to FE-016)

**Reviewed by Claude Code.**

- All 8 acceptance criteria are met. Checked by reading all changed code and tests, running the checks, and looking at a sample of screenshots on desktop and phone in both themes. The calendar icon of date fields is clear in the dark theme now.
- **GitHub's Verify steps on a clean copy:** no vulnerabilities in production packages, lint, typecheck, 40 shared and 607 backend tests, both builds, and the server layout with the real virus scanner (`smoke.sh`) pass.
- **Browser tests:** all 49 passed, in two groups. The second group passed after the test corrections below.
- **Front-end unit tests:** 505 of 505, twice in a row, after the corrections below.

### Test corrections by Claude (no application code changed)
- `front-end/e2e/04-impersonation.spec.ts`: a view of another user's portal loads a full page for every link, and the test pressed keys and buttons before the page was ready. The recorded trace showed the keys 0.16 s before the first request. This is also why this test failed once in the FE-015 review. It now waits for the bell's first request on the new page.
- `front-end/vitest.config.ts` and `src/test/setup.ts`: 20 s per test and 5 s for `findBy`/`waitFor`. In the first full run 5 tests failed on the default limits, because every file runs at once; they take 1-2 s alone.
- `receipt-whatsapp-dialog.test.tsx`: looks the row up again when the list reloads.

### Documents
- The runbook's administrator guide explains the donation form, checking a submission and payment proofs. README, client overview and build plan updated. The overview PDF must be made again (`npm run docs:pdf`).

### Not checked
- A real phone, Safari and Firefox, and the live file storage. The public form's requests should carry the right `Origin` there too, by the fetch standard, but this was not tried in those browsers (the download was too slow). If the form says it can't be opened on an iPhone, look at `origin_rejected` in Anomalies first.
- The JavaScript budget of 170 kB is still exceeded on every measured screen (Codex's measurement).

## 2026-12-22 — Documents checked after the donation form feature

- Searched every living Markdown file for outdated statements and corrected 7: `AGENTS.md`, `front-end/AGENTS.md` (the new screens, the public form's calls, payment proofs, how tests must wait), `opus_test_guide.md` (49 browser tests, a new trap), `README.md`, `01-frontend.md`, `02-backend.md` and the build plan.
- Left as they were, because they are dated records: accepted handoffs, older entries here, the November test and load reports, and the superseded `deployment-vps.md`.
- Documents only; no tests were run.

## 2026-12-23 — Vendor media feature: owner's decisions; choose the WhatsApp number (API)

**Implemented by Claude Code**, from the owner's list of 23 Dec 2026 and the new Whatix guide.

### Owner's decisions for the whole feature
- **Vendors** sign in with their Vendor ID and a one-time code from the manager, then their own password. They see only the projects assigned to them, send photos and videos, and add beneficiary families.
- **Approval:** photos and videos from vendors and from staff, and families added by a vendor, wait for approval before other staff see them.
- **Assistant Manager:** Manager Operations appoints a staff member until removed. An assistant can do what Manager Operations does, except manage staff accounts, appoint assistants or open other people's portals.
- **Who sees what:** Manager Operations sees all donors and donations. Project managers see each other's records, but not those of others.
- **WhatsApp to donors:** managers send a project's approved photos and videos to all its donors; project managers only to donors that a project manager added.
- **FFmpeg** may be added to the server for phone videos. The **Google Drive** backup waits until the owner has chosen an account.

### Behaviour (this step)
- A receipt can be sent on WhatsApp from any number Whatix offers the club (today `Hope_club_ads`, the default, and `HOPE_OPERATIONS`). The list is asked live, so a number added later appears by itself.
- Only a number on the list is accepted. If the list can't be read, a send from a chosen number is refused rather than guessed.
- The number used is kept on the receipt and in the audit entry.
- Until the "Send from" list is on the screen, receipts go out from the default number as before.

### Files
- Migration `0065_receipt_whatsapp_number.sql`, applied to the development database.
- `backend/src/lib/whatsapp.ts` (sends any mix of PDFs, photos and videos; reads `GET /numbers` instead of `/status`), `modules/receipts/`, `packages/shared/src/receipts.ts` (`WhatsappNumber`, `from`, `numbers`; `service` stays for today's screen), `backend/scripts/e2e-api.ts`, one front-end test fixture.

### Tests
- Backend 611, front-end 505, shared 40 pass; typecheck and lint clean.

### Not verified, and things to know
- Tested against a stand-in, not the real Whatix. If the installed Whatix has no `/numbers` yet, the window shows no WhatsApp state, and sending from the default number still works.
- The browser tests were not run; they run with the screens.

## 2026-12-23 — Assistant Manager; Manager Operations sees all, project managers share (API); handoff FE-017

**Implemented by Claude Code**, from the owner's decisions in the entry above.

### Behaviour
- **Manager Operations** sees every donor and donation. As with Finance, that includes editing them. It also means they can open a read-only view of the portal of users who don't manage staff.
- **Project managers** see, edit and issue receipts on each other's donors and donations, including those of a colleague who has left. They also see and decide each other's donor submissions. They still don't see records of Finance, managers or others.
- **Assistant Manager:** appointed and removed on Admin → Users. The person keeps their own role and gets it back afterwards. Both changes sign them out. Deactivating the account, or making them Manager Operations, ends it.
- **An assistant** has every permission of Manager Operations except managing staff accounts.
- Lookups, project serials and the spreadsheet import have their own permission, `settings:manage`. Everyone who had them keeps them.

### Files
- Migration `0066_assistant_manager_and_shared_scope.sql`, applied to the development database.
- `backend/src/modules/access/scope.ts` (the rule), and its users: audit, dashboard, donation-form, donor-access, donors, notifications. `users/`, `auth/`, `impersonations/`, `roles/`, `lookups/`.
- `packages/shared/src/{constants,rbac,users}.ts`; three front-end test fixtures. Docs: `README.md`, `02-backend.md`, `03-database.md`, `hope-erp/CLAUDE.md`.

### Tests
- New `assistant-manager.test.ts` (8), and new tests for shared records and submissions. Backend 622, front-end 505, shared 40 pass; typecheck and lint clean.

### Not verified, and things to know
- **Release together with FE-017.** Until then a super admin who opens the scope list for project managers in Admin → Roles can only set all or own records, and an assistant has no menu entry for Lookups and Import.
- The browser tests were not run. `04-impersonation.spec.ts` relies on the old defaults and is part of FE-017.
- If a project manager is given another role for good, the records they added go with them and leave the project managers' list.

## 2026-12-23 — Vendor portal, review by Manager Operations, videos and families (API)

**Implemented by Claude Code**, from the owner's decisions of the same day.

### Behaviour
- **Vendor account:** a manager gives a one-time code on the vendor's page (7 days, 5 tries). With it and the Vendor ID the vendor chooses a password. A new code replaces a forgotten password. Removing the access, or switching the vendor off, signs the vendor out at once. Five wrong passwords lock the account for a while.
- **A vendor** sees only the projects given to them and what they sent. No donors, money, staff names or other vendors. They send photos, videos and beneficiary families, and can take something back until it is reviewed.
- **Review:** what vendors send, and photos and videos staff upload, wait until the super admin, Manager Operations or an Assistant Manager approves them. Up to 50 at once; Before, During or After and the caption can be corrected while approving. A rejection needs a reason, which the uploader sees.
- **After approval** a photo or video is on the project for all staff, and in the portal of donors whose donation is allocated to the project. A family counts for the project, its report and the dashboard.
- **Videos** from phones, iPhones included, are converted on the server to a smaller MP4, without the place they were filmed.

### Choices the owner's list left open
- What a reviewer uploads is approved at once.
- Rejected photos, videos and families are deleted after 90 days, like rejected donor submissions.
- A video may be 300 MB and 15 minutes long. Up to about four minutes it is made to fit WhatsApp; longer ones are for the portals only. Only the converted copy is kept.
- A vendor stays signed in for 30 days. A cancelled project takes nothing more.

### Files
- Migration `0067_vendor_portal_and_review.sql`, applied to the development database.
- `backend/src/modules/{vendor-portal,media-review}/`, `modules/vendors/portal-access.ts`, `lib/video.ts`; changes in images, donor portal, beneficiaries, notifications, security, the job queue and the middleware.
- `packages/shared/src/{project-uploads,vendor-portal,constants,lookups}.ts`; one front-end test fixture.
- FFmpeg in the worker image (`backend/Dockerfile`), `scripts/check-video.ts`, `deploy/hostinger/{smoke.sh,hope-erp.nginx.conf}`, `verify.yml`, `scripts/e2e-api.ts` (two test vendors). Docs: README, 02, 03, build plan, deployment guide.

### Tests
- New `vendor-portal.test.ts` and `video.test.ts`. Backend 650, front-end 505, shared 40 pass; typecheck and lint clean.
- An iPhone-style test film was converted in the real worker image, read-only as on the server. The vendor's journey was run against the browser-test API.

### Not verified, and things to know
- **Release together with the screens.** Until then there is no page to approve on, and a photo uploaded by a project manager would wait unseen.
- **One change on the server is needed** for videos over 110 MB: see "Larger uploads" in `deployment-hostinger.md`.
- A film from a real phone, and one of several minutes, were not tried. The converter's own two tests are skipped on this PC (no FFmpeg) and run on GitHub.
- The browser tests were not run; they run with the screens.

## 2026-12-23 — Project photos, videos and reports to donors on WhatsApp (API); handoffs FE-018 to FE-020

**Implemented by Claude Code**, from the owner's decisions of the same day.

### Behaviour
- Staff choose up to 10 approved photos and videos of a project, or its completion report, the donors, and one of the club's numbers. Each file says Before, During or After.
- **Managers** reach every donor with a donation allocated to the project; **project managers** only donors that a project manager added.
- Messages go out in the background, one donor after another. When a number's daily limit is reached, or it is disconnected, the rest wait and go out by themselves for up to 7 days. Every donor's state can be followed, and the rest can be stopped.
- A donor never gets the same send twice, also after a restart or a lost connection. Two records with the same phone number get one message.
- Before each message the donor, the allocation and the files are read again: a photo deleted meanwhile is not sent.
- Donors get the report copy without other donors' names.

### Files
- Migration `0068_project_messages.sql`, applied to the development database.
- `backend/src/modules/project-messages/`, the `whatsapp` queue, `packages/shared/src/project-messages.ts`, `scripts/e2e-api.ts` (outbox shows the files), one front-end test fixture. Docs: README, 02, 03, build plan, runbook.
- Handoffs `FE-018-vendor-portal.md`, `FE-019-media-review.md`, `FE-020-whatsapp-to-project-donors.md`.

### Tests
- New `project-messages.test.ts` (12). Backend 662, front-end 505, shared 40 pass; typecheck and lint clean.

### Not verified, and things to know
- Tested against a stand-in. Nothing was sent through the real Whatix; try one project with your own number as the donor first.
- Messages that waited for the daily limit go out when the limit allows, which can be at an unusual hour.
- **Google Drive backup** is not built: it waits for the owner's choice of account.
- The browser tests were not run; they run with the screens.

## 2026-12-23 — Assistant Managers, shared records and a WhatsApp sender for receipts (FE-017)

**Implemented by Codex, from handoff `team/handoffs/FE-017-access-and-whatsapp-number.md`.**

### Behaviour
- Manager Operations can appoint or remove an Assistant Manager from Users. The badge appears beside the person’s own role. Deactivation warns that the appointment ends. Assistants can use Import and Lookups without access to staff accounts.
- Roles offers all records, records shared within the role and own records. Project managers see explanations of shared donations, donor contacts, submissions and dashboard figures.
- Staff choose the receipt sender from the club’s connected WhatsApp numbers. They can check remaining allowances and retry safely. The receipt list still shows only when the message was sent.

### Files
- In `front-end/src/`, updated Users, Roles, Lookups, Donors, Receipts, the settings page guards, navigation, `components/own-records-hint.tsx`, the shared toaster and lookup fixtures. Added `components/whatsapp-number-field.tsx` and `components/own-records-hint.test.tsx`.
- Updated component tests, `front-end/e2e/{03-screens,04-impersonation,05-notifications,receipt-whatsapp}.spec.ts`, `hope-erp/docs/01-frontend.md`, the FE-017 report and handoff index.

### Tests
- Both typechecks and front-end lint passed. All 522 unit tests passed across 63 files, including coverage for the seven acceptance criteria.
- All 50 browser tests passed. An additional scan found a success notification at 4.25:1 contrast. Fixed the shared success text colour and a clipped scope selector on phones. The final focused run passed all four impersonation, access and receipt tests. Reviewed Roles, appointment, removal and receipt dialog screenshots in both themes at 1280 and 360 px.

### Not verified, and things to know
- Tests used Chromium and the disposable stack’s Whatix stand-in. No live WhatsApp delivery, physical phone or screen reader was tested. Only the focused browser tests were repeated after the final fixes.
- After unconfirmed delivery, “Send again anyway” unlocks the sender with a new send ID. Staff can then choose a number and press Send on WhatsApp.

## 2026-12-23 — FE-017 reviewed and accepted

**Reviewed by Claude Code.** No application code changed in the review.

- All 7 acceptance criteria are met. Checked by reading all changed code and tests, running the checks, and looking at a sample of screenshots (Roles, appointment, removal and the receipt window) on desktop and phone in both themes.
- **The whole browser suite on the final code:** 50 of 50 (Codex had repeated only the affected files after its last fixes). Front-end 522 unit tests, typecheck and lint pass.
- The number a receipt is sent from stays locked whenever the outcome is unknown, so a retry can't reach the donor twice.
- **Still to be released together with FE-018 to FE-020.** Until FE-019 there is no page to approve uploads on.

### Not checked
- A real phone, Safari and Firefox, and a message through the real Whatix.

## 2026-12-23 — Vendor portal and portal access (FE-018)

**Implemented by Codex, from handoff `team/handoffs/FE-018-vendor-portal.md`.**

### Behaviour
- The sign-in page links to the vendor portal. Vendors set or replace a password with their Vendor ID and a one-time code. The code is checked only on submit. Staff, donor and vendor sessions can coexist in the same browser.
- Vendors see their assigned projects and their own submissions. They choose Before, During or After before selecting photos and videos. Each file keeps its stage and optional caption. Up to two transfer at once with progress, cancellation and retry. The page checks every five seconds while files are being prepared.
- Vendors can send family details, see reasons for decisions and withdraw undecided entries. Repeated taps use the same family request key. Cancelled projects have no sending controls.
- On a vendor record, managers can give a sign-in code, copy the instructions and remove access. Switching off a vendor warns that it also ends portal access.

### Files
- Routes and sign-in in `front-end/src/app/vendor/` and `front-end/src/app/(auth)/login/page.tsx`. Session handling in `src/proxy.ts`, `src/app/bff/[...path]/route.ts`, `src/lib/api-client.ts`, `src/lib/server/{session-cookies,refresh-session}.ts` and `src/lib/vendor-{auth,client}.ts` under `front-end/`.
- In `front-end/src/features/`, added `vendor-portal/`, shared `project-uploads/` and `vendors/components/portal-access.tsx`. Updated the vendor detail view, queries and invalidation. Moved the progress PUT from `donations/media.ts` to `front-end/src/lib/put-with-progress.ts` for reuse.
- Updated `hope-erp/docs/01-frontend.md`, the FE-018 handoff and the handoff index.

### Tests
- Shared and front-end typechecks and lint passed. All 551 unit tests passed in 67 files. New coverage includes three simultaneous sessions, code checks, upload concurrency and retry, family idempotency, decisions and access controls.
- The complete browser suite passed all 51 tests in 7.2 minutes after the last code and test changes. The new flow in `front-end/e2e/03-screens.spec.ts` covers setup, sign-out and sign-in, manager actions, revocation, renewal on navigation and submission, photos, video, families and withdrawal. All vendor routes passed axe and width checks at 360 and 1280 px in light and dark.

### Not verified, and things to know
- Used Chromium with the disposable API and simulated storage. No real phone camera, video playback, production storage, Safari, Firefox or screen reader test. Upload review by staff is a separate handoff.
- The production build succeeded. The separate performance test still exceeds the 170 kB initial JavaScript budget on all 13 measured staff routes. Paint and layout shift passed. Per-route results are in the handoff. No backend, shared contract or seed changes requested.

## 2026-12-23 — FE-018 reviewed and accepted

**Reviewed by Claude Code.** No application code changed in the review.

- All 9 acceptance criteria are met. Checked by reading all changed code and tests, running the checks, and looking at a sample of screenshots of the vendor pages (mostly phone width, light and dark).
- **My own runs:** browser suite 51 of 51, front-end 551 unit tests, typecheck and lint pass.
- **Sessions:** the portal now sends the API only the cookies of the area being called (staff, donor or vendor). Checked against the API: donor and vendor cookies are read only under their own paths, so nothing else depended on them.
- **Added to FE-019:** a small picture of each chosen photo before sending, because the file name alone doesn't tell photos apart.
- **Still to be released together with FE-019 and FE-020.**

### Not checked
- A real phone and its camera, playing a real video, Safari and Firefox, and uploads to the live server's storage.
- Staff pages still load more JavaScript than the 170 kB target (known, listed in the front-end spec).

## 2026-12-23 — Handoff FE-021: our own controls instead of the browser's

**Written by Claude Code at the owner's request. No application code changed.**

- The owner doesn't want plain browser controls in the portal. The UI library is Radix (`radix-ui`) with our own kit in `front-end/src/components/ui`, but dropdowns, dates, checkboxes, radios, sliders, progress bars and number fields still used the browser's.
- Counted: 42 dropdowns and 15 date fields, plus the smaller ones listed in the handoff.
- **This reverses an earlier choice** of the native dropdown (made for the content security policy, form handling and phones). The handoff says how each is still met.
- Radix has no calendar. The handoff proposes `react-day-picker` (MIT) as the only new library, **approved by the owner the same day**, on condition that the security policy is not weakened.
- **Order:** FE-019, then FE-021, then FE-020, so FE-020 is built with the new controls.
- **Checked in Chromium under the production security policy** (a small test page outside the repository): Radix controls, the searchable list and the calendar work with nothing blocked, as long as Radix Select gets the page nonce. No known vulnerabilities (`npm audit`). Not checked in Safari or Firefox.

### Files
- `team/handoffs/FE-021-ui-kit-controls.md` (new), `FE-020-whatsapp-to-project-donors.md` (depends on FE-021), `team/handoffs/README.md`.

## 2026-12-23 — Review of photos, videos and families (FE-019)

**Implemented by Codex, from handoff `team/handoffs/FE-019-media-review.md`.**

### Behaviour
- With `media:review`, staff open Review after Projects or from a notification for a specific project. They can edit a stage or caption before approval, select files in order, approve a whole project or give one reason for a rejected batch. A 409 shows the conflict and reloads the current filters. No part of the decision is resubmitted.
- Families has its own tab. Approval adds the household to the project. The phone layout keeps the details and decision together.
- Vendor and staff pickers show each chosen photo beside its name. On a project, uploaders see the files they sent, processing progress and rejection reasons. Other staff need review permission to see waiting files. Reviewers’ own uploads appear when processing finishes.
- The gallery shows approved photos and videos by stage. Donors can play project videos from their donation. Reports still require an approved After photo.

### Files
- Added `front-end/src/app/(portal)/media-review/` and `front-end/src/features/media-review/`. Updated `proxy.ts`, navigation, shortcuts, audit badges and notification tests. Increased the shared toast close button to at least 28 px after axe flagged a small target during review.
- Updated the shared `features/project-uploads/` picker and preview, project gallery, uploads and video captions, report guidance and donor media viewer. Removed the old staff photo upload calls.
- Extended `front-end/e2e/03-screens.spec.ts` with `front-end/e2e/media-review.ts`. Updated `hope-erp/docs/01-frontend.md` and the handoff and index.

### Tests
- Both typechecks and front-end lint passed. All 563 unit tests in 69 files passed, including conflict handling, permissions, selection order, video controls and thumbnail cleanup.
- The full Chromium suite passed all 51 tests in 8.2 minutes. The Review grid, viewer, family table and reason dialog passed axe in light and dark at 360 and 1280 px.

### Not verified, and things to know
- Whole-project selection stops above 50 waiting files and asks for smaller batches so each decision stays atomic. The reviewer count reads all pages of waiting files for that project.
- Chromium played a generated WebM through the test storage fixture because the disposable worker writes a marker. Live storage, MP4 processing, a physical phone, Firefox, Safari and screen readers were not checked.
- All 13 routes in the separate performance suite remain above the 170 kB JavaScript budget. Paint and layout shift passed. The FE-019 report lists each result.

## 2026-12-23 — FE-019 reviewed and accepted; pictures no longer load again every 5 seconds

**By Claude Code.**

### Review of FE-019
- All 9 acceptance criteria are met. Checked by reading all changed code and tests, running the checks, and looking at screenshots of the grid, viewer and Families (desktop and phone).
- **My own runs:** browser suite 51 of 51, front-end 563 unit tests, typecheck and lint pass.

### Fixed in the API (`backend/src/lib/storage.ts`)
- **Fault:** every answer carried newly signed links. While a video was being prepared, the vendor and project pages read their list every 5 seconds, so the browser loaded every picture again and a playing video stopped. Present since FE-018 and missed in its review. Never released.
- **Now:** links that work for an hour are the same for 5 minutes. They are signed as of the start of those 5 minutes, so none works longer than before (55 to 60 minutes). Short-lived links (receipts, reports, CNIC pictures, project photos) are signed as before.
- **Tests:** 3 new in `storage.test.ts`, two of which failed before the fix. All 665 backend tests pass. A throwaway copy of the live server's storage version (versitygw v1.11.0) accepts the links, also for seeking, and refuses a changed lifetime.
- **In a browser on the vendor page, 17 seconds:** with links that change on every read, all pictures loaded again at each of the 3 reads and the video stopped; with an unchanged link, nothing loaded again and the video went on.
- **Left:** a video can still stop once when the 5 minutes end. Added to FE-021 (4.7), with going to the next file after a decision.

### Not checked
- A real phone, Safari and Firefox, and a real converted video on the live server.

## 2026-12-23 — Preparing the private GitHub repository

**By Claude Code.** The owner makes the repository private; nothing on the server or GitHub was changed by Claude.

- `hope-erp/docs/deployment-hostinger.md`, appendix A: new steps for a server that is already running (key first, test, then private).
- `.github/workflows/verify.yml`: the three long jobs may take 60 minutes instead of 30, because GitHub's machines for private repositories have half the processors. The browser tests took 13.5 minutes in the last run.
- **Tested:** the server commands in a throwaway container. A key GitHub does not know changes nothing. The successful switch was only simulated.
- **History:** a search of every commit by file name and for common key and token patterns found no private files or keys.
- **Not verified:** the checks on GitHub's smaller machines. The next push shows it.

## 2026-12-23 — The GitHub repository is private

**Done by the owner, checked by Claude Code.**

- The code, its files and its download can no longer be opened without signing in (all answer 404). The owner's PC still reads the repository.
- The server's update check ran without an error after the switch, so it reads the private repository with its own read-only key. The live site is unchanged (`983c9a5`).
- **Not verified:** a full deployment, and GitHub's checks on the smaller machines. The next push shows both.

## 2026-12-23 — Shared portal controls and continuous media review (FE-021)

**Implemented by Codex, from handoff `team/handoffs/FE-021-ui-kit-controls.md`.**

### Behaviour
- Staff, donors, vendors and public visitors now use the shared controls. Short lists open a dropdown. Long lists can be searched. Forms keep saved choices while options load and preserve empty options.
- Type `23/12/2026` or `23 Dec 2026`, or open a Sunday-first calendar with month, year, Today and optional Clear. Invalid text stays visible and blocks Save. Form values, filters and requests stay `YYYY-MM-DD`. The calendar loads on first open.
- An open video keeps playing on the same link across list refreshes. It can switch to a renewed link after an error. Approving or rejecting in Review advances to another waiting file in the current grid, closes after the last and keeps the other selections.

### Files
- `front-end/src/components/ui/` contains the list, calendar, date text, selection, slider, progress, disclosure, input and tooltip controls. `src/app/providers.tsx` passes the page nonce to Select. `src/instrumentation-client.ts` puts Zod in interpreted mode to avoid a dynamic code probe under the existing CSP.
- Migrated forms and filters under `front-end/src/features/`, plus `src/components/whatsapp-number-field.tsx` and `src/styles/globals.css`. Playback and review changes are in `project-uploads/signed-video.tsx`, `preview.tsx`, the donor media gallery and `media-review/`.
- Updated `front-end/eslint.config.mjs`, `front-end/AGENTS.md`, `front-end/package.json`, `package-lock.json`, `hope-erp/docs/01-frontend.md`, the handoff and index. The only new direct dependency is `react-day-picker` 10.0.3.

### Tests
- Front-end and shared typechecks and front-end lint passed. All 581 unit tests in 73 files and 52 browser tests passed. Added kit and playback tests, updated request and review checks, and shared option and date helpers in `src/test/controls.ts` and `e2e/helpers.ts`.
- `e2e/03-screens.spec.ts` checks open lists and calendars in both themes at 360 and 1280 px, focus, filter links and Back. `perf/controls.spec.ts` checks the production CSP, viewport nonce and on-demand loading.
- The production controls test passed. The performance command exited 1 because all 13 routes exceeded the 170 kB JavaScript target both before and after. First-load JavaScript increased by 1.9–21.3 kB, most on Audit. Paint and layout shift passed on every route (highest LCP 372 ms, highest CLS 0.019). Per-route measurements are in the FE-021 report.

### Not verified, and things to know
- Checked Chromium and screenshots on the disposable stack. No physical phone, Firefox, Safari, screen reader or live converted video across a real link change. The review viewer stays on its current page of files.
- No CSP changes, API changes, shared schema changes or seed changes. FE-020 remains separate.

## 2026-12-23 — FE-021 reviewed: one change requested (FE-021b)

**By Claude Code.**

- **Accepted on review:** the shared controls, the two video and review follow-ups from FE-019, and the unchanged security policy. My own runs: 581 unit tests, 52 of 52 browser tests, typechecks, lint, and the production check of the controls. I also opened New donation and the public donation form (360 px) on a production build: nothing was blocked.
- **Sent back:** correcting only the day or month of an existing date gives a wrong text (23 to 15 shows `01/12/20265`). Save refuses that text. Handoff `team/handoffs/FE-021b-date-editing.md` has the cases and a tried solution.
- FE-021 stays uncommitted until FE-021b is accepted. FE-020 comes after it.
- **Not checked:** a real phone, Safari, Firefox and screen readers.

## 2026-12-23 — Editing part of an existing date (FE-021b)

**Implemented by Codex, from handoff `team/handoffs/FE-021b-date-editing.md`.**

### Behaviour
- Editing just the day or month keeps the cursor in place. Valid dates still update the form or filter immediately. Leaving the field formats them as `DD/MM/YYYY`. Invalid text stays visible and blocks Save.

### Files
- Updated `front-end/src/components/ui/date-picker.tsx`, its adjacent `date-picker.test.tsx`, the Audit test in `front-end/e2e/03-screens.spec.ts`, the FE-021b handoff and its index.

### Tests
- Both typechecks and lint passed. All 593 unit tests and all 52 browser tests passed. The new tests use selections, Delete and Backspace on existing dates, check required and optional fields and verify the Audit filter URL after keyboard editing.

### Not verified, and things to know
- Browser checks used Chromium with the disposable API. No physical phone, Safari or Firefox check. FE-021 remains uncommitted for review.

## 2026-12-24 — FE-021 and FE-021b accepted

**By Claude Code.**

- **Accepted:** the shared controls in every portal, and the fix for editing part of a date.
- **My own checks on the final code:** 593 unit tests, 52 of 52 browser tests (8.5 minutes), both typechecks and lint. Six ways of editing an existing date, run on the real field in Chromium, all give the wanted date.
- **An earlier browser run on 2026-12-23 was not counted.** The PC went into standby several times, and four tests failed around those moments. The run above had no standby and no failures.
- **Known:** all 13 measured routes stay above the 170 kB JavaScript target, as before FE-021 (now 322 to 450 kB). A separate clean-up is suggested after the release.
- **Not checked:** a real phone, Safari, Firefox and screen readers.
- Next: FE-020.

## 2026-12-24 — Security review of the vendor portal, uploads and WhatsApp sending

**By Claude Code.** Nothing here was on the live site yet. An independent reviewer checked the vendor portal and uploads; every finding was confirmed in the code or with a failing test before it was fixed.

### Behaviour
- **A photo can't be swapped after the review (serious).** A vendor could take a photo back and send another one under the same id, so a reviewer with an open page approved the new file. Each upload now gets its own id from the server, and approving the old one is refused. One person's upload can no longer be reached by guessing its id either.
- **A deactivated account sends nothing more.** WhatsApp messages it had queued are stopped. Before, they still went out.
- **Limits for each vendor:** 5 GB of uploads in 24 hours, 400 items an hour, 500 photos and videos and 500 families waiting for review, 20 videos being prepared. Abandoned uploads are cleaned up faster (5,000 a run, was 500).
- **Videos:** a picture larger than 4K is refused with the reason. A film longer than it claims is cut. The converter no longer sees the server's passwords and keys, and the live worker may use at most 4 GB of memory.
- **Switching a vendor off** ends their sign-ins and unused code for good. After switching on again they sign in with their password.
- **A password reset** also ends a sign-in or refresh that runs at the same moment.
- **The password-spraying alarm** now counts Vendor IDs and Donor IDs. Before, it saw email addresses only.
- A donor's name containing `$&` is sent as written.

### Files
- Migration `0069_upload_source.sql` (applied to the development database); `backend/src/db/schema.ts`.
- `backend/src/modules/`: `media-review/uploads.ts`, `vendor-portal/{projects,service}.ts`, `vendors/{portal-access,service}.ts`, `project-messages/{service,sender}.ts`, `users/service.ts`, `security/monitor.ts`; `backend/src/lib/{video,quarantine-sweep}.ts`; `backend/src/middleware/rate-limit.ts`; `deploy/hostinger/compose.yaml`.
- `README.md`, `hope-erp/docs/02-backend.md`, `hope-erp/docs/03-database.md`.

### Tests
- All 674 backend tests (51 files) and 40 shared tests pass; typechecks and lint pass. New tests: the swapped file, a chosen id, a double run, vendor limits, switching off, the reset race, the alarm, a deactivated sender, a donor's name.
- Real FFmpeg with 4 GB of memory and a 1.5 GB `/tmp`: a 4K film converts, an 8K film is refused, a 120-second film that claims 3 seconds is cut at 5.
- Storage of the live version (versitygw 1.11.0): refuses a file larger than its link was made for.

### Not verified, and things to know
- The browser suite has not been run by Claude on these changes. It runs with the review of FE-020.
- The amounts above are Claude's choice, not the owner's.
- **Accepted as they are:** Vendor IDs follow one another, so anyone can lock a vendor's account or use up a setup code with wrong tries; a manager gives a new code. A file link already opened works for up to an hour after access is removed.
- When the daily 5 GB is reached, the portal says "Try again in ... seconds". Clearer words are a small front-end change for later.

## 2026-12-24 — Project updates to donors on WhatsApp (FE-020)

**Implemented by Codex, from handoff `team/handoffs/FE-020-whatsapp-to-project-donors.md`.**

### Behaviour
- Staff with `projects:message` can choose up to ten approved photos and videos in order or send the completion report. They can select a club number, edit the suggested text, preview the first donor’s message and confirm. Read-only views hide the card.
- The sheet lists only donors the API allows and counts the others. It explains blocked numbers and leaves a donor unchecked if they already have all the chosen files or the selected report. Select all follows the search across pages.
- One key per open sheet prevents duplicate sends. After a lost response, the same sheet can repeat only the exact request. Active sends refresh every ten seconds. Staff can see why a message is waiting and stop the rest. A confirmed failure can start a new send with another confirmation. For partial or unconfirmed results, ask the donor what arrived first.

### Files
- `front-end/src/features/project-messages/` contains the API calls, card, history, sheet, file and donor choices, pagination and tests. `front-end/src/features/projects/components/project-detail-view.tsx` displays the card and `front-end/src/features/lazy-forms.ts` loads the sheet on demand.
- `front-end/e2e/03-screens.spec.ts`, `media-review.ts` and `project-whatsapp.ts` cover the browser flow. Updated `hope-erp/docs/01-frontend.md`, the FE-020 handoff and the handoff index.

### Tests
- Both typechecks and front-end lint passed. All 610 unit tests in 74 files passed, including 17 new cases. All 53 browser tests passed on the disposable stack.
- Chromium checked project manager visibility, the second sender, file order and captions, waiting and cancellation, and a failed report followed by a deliberately confirmed new send. The sheet and expanded card passed accessibility and width checks at 360 and 1280 px in light and dark themes.

### Not verified, and things to know
- Only the WhatsApp stand-in received browser messages. No live delivery, physical phone, Safari, Firefox or screen reader check.
- Edit project said a blank completion date would use today, but required a date to save the completed project. The test chose Today. The form is unchanged.

## 2026-12-24 — FE-020 accepted; an empty completion date means today

**By Claude Code.**

- **Accepted:** sending a project's photos, videos and completion report to its donors on WhatsApp.
- **Fixed on the server** (found by Codex): Edit project says that an empty completion date means today, but completing an existing project that way was refused. It now gets today's date. A project that is already completed still can't lose its date. Files: `backend/src/modules/projects/service.ts`, `backend/test/integration/projects.test.ts`.
- **Fixed in a browser test:** `front-end/e2e/media-review.ts` pressed Escape while an approval was still being saved, which the review window ignores on purpose. On a busy PC the window then stayed open and the test failed. It now waits for the next file.
- **My own checks on the final code:** 610 front-end unit tests, 53 of 53 browser tests (9.6 minutes), 674 backend and 40 shared tests, typechecks and lint. I looked at the sending window and the list of sends at 1280 and 360 px, light and dark. This browser run also covers this morning's security fixes.
- **An earlier browser run today failed** at the test described above; the WhatsApp test then failed at sign-in and 10 tests did not run. The full run after the fix passed.
- **Not checked:** a real WhatsApp message, a real phone, Safari, Firefox and screen readers.
- Next: the release checks.

## 2026-12-24 — Browser tests made reliable on GitHub's machines

**By Claude Code.** GitHub refused the push of `eef92be`: 3 of 53 browser tests failed and 10 did not run. The live site stayed on `983c9a5`. The app itself is unchanged by this entry.

### Causes
- **Photo review:** Claude's change of the same day expected a certain next file. Files upload side by side, so their order varies.
- **Viewer sign-in:** a development server built each page during the test. On GitHub's 2 processors (the repository is private since 23 Dec) the first dashboard most likely took longer than the 15 seconds allowed. A two-processor run here spent 7.6 seconds on it.
- **WhatsApp:** a knock-on. After a failure the suite signs the administrator in again, a sixth time in 15 minutes; the app allows five.
- A two-processor run here also showed clicks being lost because the page's script had not started yet (donor "Sign out").

### Changes, tests only
- `front-end/playwright.config.ts`: the suite builds the portal and serves it as on the live site, always in `.next/e2e`.
- `front-end/e2e/test.ts` (new): no page can be clicked before React has taken over. Every spec imports `test` from it.
- `PACE`: on GitHub every time limit is three times as long. What is checked is the same.
- `media-review.ts` accepts any next file. `AGENTS.md`, `front-end/AGENTS.md`, `opus_test_guide.md` and `README.md` describe this.

### Tests
- On a clean copy without a cache: 53 of 53 with two processors (9.1 minutes) and 53 of 53 with one. A temporary test with delayed scripts passed with the guard and lost the click without it.

### Not verified
- GitHub's own machines: the next push shows that.

## 2026-12-24 — Vendor portal, media review and WhatsApp to donors are live (`6e05229`)

**By Claude Code.** The live site moved from `983c9a5` to `6e05229` at 13:50 (Pakistan time).

### What happened
- GitHub's browser tests failed on `6e05229` while the repository was private: 41 passed, 2 failed, 10 did not run. The donor stayed on the sign-in page in the vendor test; the WhatsApp failure was most likely a knock-on of the sign-in limit.
- The owner made the repository public again and re-ran the same commit. It passed and was deployed. No code changed in between.

### Checked from outside
- The new version answers, sign-in pages open, signed-out requests for donors, donations and projects are refused, and the security headers are present.

### Open
- **The cause of the private-repository failure is not known.** Slower machines are suspected, not proven. 54 donor sign-ins under uneven slowness here did not reproduce it. The test donor signs in 5 times in one run, exactly the limit. Next step: read `playwright-results` from the failed attempt.
- The repository is public until that is solved.

### Not verified
- Signed-in screens on the live site, the live background worker (video conversion, virus scan), a real vendor phone and a real WhatsApp message.

## 2026-12-24 — Documents closed after the release

**By Claude Code.** Documents only.

- **Handoffs:** FE-017 to FE-021b are accepted and live. Codex has no open work; the next handoff is FE-022.
- **Updated:** `04-build-plan.md` (vendor work ticked), `deployment-hostinger.md` (repository public again, Google instead of Cloudflare R2 for off-server backups, private repository as an open item), `team/README.md` and `AGENTS.md` (vendor portal belongs to Codex's area), `team/handoffs/README.md`.
- **Correction:** the FE-020 entry of this date says 674 backend tests passed. It was 672 passed and 2 skipped, because this PC has no FFmpeg.
- **Open, in this order:** the first real vendor upload and WhatsApp send, the browser tests on GitHub's private machines, then Google storage.

## 2026-12-24 — End of day: server confirmed, test recording lost

**By Claude Code.** Notes only.

- The owner confirmed on the server: `.update-status` says `live 6e05229…`, and the Nginx site file has the 310 MB upload limit.
- The recording of the failed browser tests on `6e05229` is no longer on GitHub, most likely removed by the re-run. The cause stays unknown.
- **Proposed, waiting for the owner:** print the page's message when a test sign-in is stuck, name recordings per attempt, use a second test donor. Then make the repository private and prove it with a push.
- **Still to try on the live site:** one vendor's phone, video conversion, one real WhatsApp message.
