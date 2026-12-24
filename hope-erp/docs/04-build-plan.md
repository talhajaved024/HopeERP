# 04 — Build plan (work through in order)

Each task: implement → tests → `npm run typecheck && npm run lint && npm test` green → tick the box.
Do not start a milestone until the previous one's tasks are ticked. Milestones follow the proposal timeline (8–10 weeks).

## M0 — Foundations (week 1)
- [x] **M0.1 Monorepo scaffold.** npm workspaces `apps/api`, `apps/portal`, `packages/shared`; root scripts from `CLAUDE.md`; TS strict base config; ESLint + Prettier; Vitest workspace.
  - AC: `npm run typecheck`, `npm run lint`, `npm test` run across all workspaces.
- [ ] **M0.2 Local stack.** `docker-compose.yml` (provided) boots; `.env.example` copied to `.env`.
  - AC: `docker compose up -d` healthy; `psql` connects.
- [x] **M0.3 Migrations runner.** `npm run db:migrate` applies `db/bootstrap/roles.sql` once then `db/migrations/*.sql` in order, tracking applied files in `public.schema_migrations`.
  - AC: fresh DB → all applied; rerun is a no-op.
- [x] **M0.4 Drizzle introspection.** `npm run db:introspect` generates `apps/api/src/db/schema.ts`.
- [x] **M0.5 DB rule tests.** Testcontainers test reproducing the 5 verified behaviours in `docs/03-database.md §4`.

## M1 — API core & auth (weeks 2–3)
- [x] **M1.1 App skeleton.** `config/env.ts`, `app.ts` middleware order (02-backend §4), `/healthz`, pino with redaction, error handler with the mapping table (§7).
  - AC: invalid env exits non-zero; unknown route → 404 problem JSON; thrown error → 500 without stack.
- [x] **M1.2 Auth.** login, MFA, refresh rotation + reuse detection, logout/logout-all, forgot/reset, `/auth/me`, sessions; cookies per §5; seed script creating first admin from env.
  - AC: tests for lockout, rotation, reuse revokes family, MFA enforced for finance/admin.
- [x] **M1.3 RBAC.** permission map + `authorize()`; router test that fails if any `/v1` route lacks `authorize`.
- [x] **M1.4 CSRF + rate limiting** (Valkey-backed).
- [ ] **M1.5 Shared schemas + OpenAPI.** `packages/shared` Zod schemas; `npm run openapi` generates types.

## M2 — Portal shell & auth UI (weeks 2–3, parallel)
- [ ] **M2.1 Design tokens & UI kit.** globals.css from 01-frontend §3; shadcn/ui components themed; Storybook light/dark.
- [x] **M2.2 Shell.** sidebar (role-aware), topbar, theme toggle, ⌘K stub, idle lock.
- [x] **M2.3 proxy.ts + BFF.** CSP nonce headers, session redirect, `/bff/[...path]` forwarding with CSRF; 401 → refresh once → login.
- [x] **M2.4 Login + MFA screens.**
  - AC: E2E: admin logs in with TOTP and reaches dashboard; wrong password shows generic error.

## M3 — Donors, donations, payments (weeks 2–3)
- [x] **M3.1 Donors API** (CRUD, search, timeline, code generation `DN-000001`).
- [x] **M3.2 Donors UI** (list, search, sheet, detail timeline).
- [x] **M3.3 Donations API** with idempotency (incl. concurrent same-key race) and nested first payment.
- [x] **M3.4 Payments API** (record, reverse) — 422 on overpayment.
- [x] **M3.5 Donation & payment UI** (multi-step sheet, remaining meter, reverse dialog).
  - AC: E2E: create donor → donation 100,000 with 40,000 payment → status Partial → pay 60,000 → Paid.

## M4 — Projects, beneficiaries, allocations (weeks 4–5)
- [x] **M4.1 Projects API** (CRUD, status rules, code `HP-YYYY-NNNN`, funding view).
- [x] **M4.2 Beneficiaries API + UI editor.**
- [ ] **M4.3 Projects UI** (table, kanban drag, map lazy-loaded, detail panel, progress).
  - Done: table, board with drag + optimistic move, map view (lazy-loaded, checked in a browser), detail page, progress slider, funding bar. Pending: slide-over panel route, signed-in browser run-through.
- [x] **M4.4 Allocations API** (422 over-allocation; blocked for completed/cancelled projects).
  - Open: `DELETE /allocations/:id` is not implemented — 02-backend §8 lists it, but 03-database §7 gives `hope_app` no DELETE on `donation_allocations` and CLAUDE.md says allocations are never deleted.
- [x] **M4.5 Allocations UI** (drag & drop, split slider, optimistic + rollback).
  - AC: two parallel allocations exceeding the donation → exactly one succeeds.

## M5 — Documents & images (week 6)
- [x] **M5.1 Storage + presigned uploads + image worker** (sharp, variants, quarantine → projects/).
- [x] **M5.2 Gallery UI** (drag-drop, reorder, before/after compare).
  - Reorder is by earlier/later buttons (keyboard-friendly), not drag. Not yet run through signed in.
- [x] **M5.3 Browser pool + receipt template + receipt worker** (network blocked, sha256 stored).
- [x] **M5.4 Receipts API + UI** (issue → job progress → preview/download/email/void).
  - AC: receipt numbers sequential; second active receipt for same donation → 409; void requires reason.
  - AC met by API tests. UI built; not yet run through signed in.
- [x] **M5.5 Email worker** (Mailpit locally) with retries + dead-letter.
- [x] **M5.6 Completion report** template, worker, API, builder UI (requires completed + ≥1 after image).
  - Builder UI not yet run through signed in. Exports on `/reports` belong to M6.3.

## M6 — Dashboard, search, exports (week 7)
- [x] **M6.1 Dashboard API** (mv refresh job every 10 min, summary endpoint) + UI widgets with streaming.
  - Migration `0003_dashboard_refresh.sql`: hope_app cannot REFRESH a view it does not own, so the refresh goes through a SECURITY DEFINER function.
- [x] **M6.2 Global search** `/v1/search` + ⌘K palette.
- [x] **M6.3 Exports** CSV/XLSX streamed, formula-injection safe.
- [x] **M6.4 Admin** users, sessions, audit explorer.
  - M6 screens are built and tested at API level; not yet run through signed in.

## M7 — Import & hardening (weeks 7–8)
- [x] **M7.1 Spreadsheet import** staging → dry-run → commit (03-database §9).
  - Migration `0004_import_staging.sql`. The CSV column layout is our own (see `packages/shared/src/imports.ts`); it still has to be matched against HOPE Club's real tracking spreadsheet.
- [ ] **M7.2 Security pass:** headers verified, ZAP baseline scan clean, dependency audit, secrets scan.
  - Done: headers, cookie flags and "no token in web storage" asserted in `front-end/e2e/01-auth.spec.ts`; `npm audit --omit=dev` is clean (uuid under exceljs overridden); pattern scan for committed secrets found only the git-ignored local dev JWT key.
  - Done since (26 Nov): the dev-only advisories are resolved (vitest 5, testcontainers 12, overrides for drizzle-kit's esbuild and glob), so `npm audit` reports 0. A static security audit was run (`security-audit-report.md`: CONDITIONAL PASS; M1–M3 and L1–L4 resolved, L5 and I1 open).
  - Done since (1 Dec): a security assessment supplied by the owner had nine findings; eight were fixed. SEC-002 (a locked account also keeps its owner out) waits for the owner's decision (`app_context.md`, 1 Dec).
  - Done since (16 Dec): `verify.yml` runs `npm audit --omit=dev --audit-level=high` and refuses commits with settings files, keys or known token formats.
  - Pending: ZAP baseline scan. A dedicated secrets scanner (gitleaks) is not used.
- [ ] **M7.3 Performance pass:** Lighthouse CI + size-limit budgets green; k6 200 VU test meets p95 targets.
  - k6, 200 virtual users, ~207 req/s, 0 % failures: p95 read 34 ms (target 120), p95 write 42 ms (target 250). `backend/load/api.k6.js`. Measured on a developer laptop with the API under the TypeScript runner; repeat on production-like hardware.
  - Production build, per route (`npm run test:perf -w front-end`): CLS 0, LCP 84–410 ms unthrottled. **JavaScript 249–292 kB against the 170 kB budget — not met.** Was 317–356 kB; reduced by moving plain constants out of the schema modules, loading forms, the command palette and the shortcut sheet on first use, and dropping the animation library from the dashboard. React + Next.js alone are ~115 kB, so 170 kB needs either fewer shell libraries or a revised budget — decision pending.
  - Done since (26 Nov): load tests at 200 and 1,000 users for the API and the portal's production build, 0 failures (`docs/load-test-report.md`); list indexes (migrations 0020–0026) and 20-row keyset pages.
  - Not done: Lighthouse CI (throttled 4G LCP, score ≥ 95).
- [ ] **M7.4 Accessibility pass:** axe zero serious; keyboard-only run-through of main flow.
  - Done: axe (WCAG 2.2 A/AA) has no serious or critical violation on every screen in light and dark, plus detail pages, sheets and the command palette (`front-end/e2e/03-screens.spec.ts`). Shortcuts and focus visibility are tested.
  - Pending: completing the whole main flow with the keyboard only.

## M8 — Release (weeks 8–10)
- [x] **M8.1 Dockerfiles** (api, worker, portal; non-root) + production compose/IaC.
  - `backend/Dockerfile` (targets api, worker, migrate), `front-end/Dockerfile`, `docker-compose.prod.yml`. All four images were built and started: migrate applied the 5 migrations to a clean PostgreSQL 18, the API ran with `NODE_ENV=production`, the portal served `/login` with the production CSP, the worker rendered a PDF as uid 1001.
  - Not exercised: the compose file's `read_only` / dropped-capabilities settings under real traffic; PgBouncer and TLS are left to the hosting platform. The worker image is 3.9 GB (full Playwright base) and could be slimmed to Chromium only.
- [x] **M8.2 CI/CD** pipeline (16 Dec 2026, modelled on the owner's MileNVia pipeline).
  - `.github/workflows/verify.yml`: lint, typecheck, tests, dependency audit, builds, the browser suite, and a start-up of the VPS layout (`deploy/hostinger/smoke.sh`). On `main`, `promote` fast-forwards `production`; the VPS timer deploys it with no downtime.
  - First green run 16 Dec (`36f87b6`). The old `ci.yml` (GHCR, placeholder deploy jobs) was removed.
  - Not built: SBOM, image scanning and a separate staging server.
- [ ] **M8.3 Backups** configured + restore test documented.
  - Restore drill scripted and run (`db/restore-test.ps1`): dump → restore into a clean server → identical row counts → money check. Policy and procedure in `docs/runbook.md` §6.
  - Production (16 Dec): nightly and pre-deployment `pg_dump`s on the VPS. **Open:** an off-server copy, and a restore rehearsed against a production backup.
- [x] **M8.4 Runbook & admin guide** in `docs/runbook.md`.
- [ ] **M8.5 UAT fixes, training, handover.**

## Built outside the milestones (26–27 Nov 2026)
Requested by the owner after M8; details and verification are in `app_context.md` (repository root). The schema was at migration `0040` when this section was written; it is now at `0064`.

- [x] Impersonation: super admin read and write, other administrators read only; end tracking.
- [x] Roles, permissions, payment methods and status labels as data; `super_admin` role; profile pictures.
- [x] Donor email and phone encrypted at rest; reads audited; always-fresh data.
- [x] Security monitoring: attack detection, automatic IP blocks, Anomalies screen.
- [x] Real-time notification bell (role-based).
- [x] Load tests at 1,000 users; list indexes; 20-row keyset pages; "busy" screen.
- [x] Security audit findings M1–M3 and L1–L4 resolved.
- [x] Two-step verification required for every role; abandoned uploads cleaned up.
- [x] Donor portal (29 Nov): Staff / Donor sign-in with a spring flip, donor registration with email confirmation and Google sign-in, donors see their own donations, project progress, photos, videos and receipts; staff share photos and videos per donation (migration `0030`). Google needs OAuth credentials; email registration needs live email (M9).
- [x] Checks and balances (29 Nov): the New donation form warns about a donor's unpaid earlier donations and offers to record a payment instead; a project needs allocated donations before it can be funded, in progress or completed, and a written reason to complete below its estimated cost (migration `0031`).
- [x] Lookups and the tracking sheet (29 Nov): Admin → Lookups (Projects, Paid Via with bank details, Project Type, Source); the donation form and the donations list follow the club's Excel sheet, with an automatic Record No continuing its numbering (migrations `0032`–`0034`). Open: importing the sheet's 206 existing rows.
- [x] Logic, load and security test of 29 Nov (`docs/test-report-2026-11-29.md` → `HOPE-ERP_7_Test_Report_2026-11-29.pdf`): four cross-module rules added, one 500 fixed, two accessibility faults fixed.
- [x] Announcements to donors (30 Nov): super admins and administrators write them in Admin → Announcements; every donor sees the live ones in a bell and, unread, on their home page (migration `0037`). Not built: sending an announcement by email (needs M9).
- [x] Donor sign-in hardening (30 Nov): one account per mailbox whether the donor uses a password, Google or both (Gmail spellings included, migrations `0038`–`0040`); Google trusted only for Gmail and Workspace addresses; unconfirmed accounts cannot be confirmed by a reset link.
- [x] VPS deployment guide (`docs/deployment-vps.md`), with code tasks G1–G8 for the deployment. Superseded on 16 Dec 2026 by `docs/deployment-hostinger.md`, which the installation followed.

## Built outside the milestones (December 2026)
Details in `app_context.md`; front-end work by Codex through `team/handoffs/`.

- [x] Team process (16 Dec): Claude Code (PM, backend, database) and Codex (front end), working through handoffs.
- [x] Donor identity (FE-001): every portal account linked to one donor record with a Donor ID; phone number required and unique from 16 Dec; staff confirm phone matches; setup codes; donation journey; donor completion report (migrations `0046`–`0049`).
- [x] Staff invitations by email through Gmail; reset links instead of temporary passwords; Manager Operations can invite (FE-002, migration `0050`).
- [x] Receipts on WhatsApp through Whatix (FE-003, migration `0051`); receipt redesigned to match the paper receipt.
- [x] Two-step setup with a QR code and six digit boxes (FE-004); "HOPE Club ERP was updated" notice (FE-005).
- [x] Project managers add and update donors, donations, payments, projects and reports, issue receipts, and remove nothing (migrations `0052`, `0053`); screens in FE-007. Finance sees all records (`0054`).
- [x] Project types belong to a project (migration `0055`, FE-008, 21 Dec): grouped Projects tab in Lookups; the project form offers the chosen project's types.
- [x] Vendors (migration `0056`, FE-009, 21 Dec): Vendors screen for managers, optional vendor on projects.
- [x] Project serials `FH01178-026` (migrations `0057`, `0058`), continuing from Excel; the counts and a type's serial in Lookups (FE-010, accepted 21 Dec).
- [x] New Donation: Project, then its types, then the project's serial (migration `0059`; FE-011, accepted 21 Dec).
- [x] No duplicate records (migration `0060`; FE-012, accepted 21 Dec).
- [x] Tell the second person when a record changed while they edited it (migration `0061`; FE-013, accepted 21 Dec).
- [x] Donation form for donors with a link per staff member, donor submissions, payment proofs, donations sent from the donor portal (migrations `0062`–`0064`). FE-014, FE-015 and FE-016, accepted 22 Dec.
- [x] Vendors send photos, videos and families; Manager Operations reviews; donors get them on WhatsApp. WhatsApp number (`0065`), Assistant Manager and shared records (`0066`), vendor portal and review (`0067`), WhatsApp to a project's donors (`0068`), security review (`0069`). Screens: FE-017 to FE-021b, accepted 23 and 24 Dec. Live since 24 Dec (`6e05229`). Still to try on the live site: a vendor's own phone, video conversion and a real WhatsApp message.
- [x] **Production on the VPS (16 Dec):** `https://hope.brandmatrix.net`, empty database, first super admin, automatic updates and nightly backups.

## M9 — Live email provider (planned; the system went live on Gmail)
**Interim since 16 Dec 2026:** all email (staff invitations and resets, donor confirmations and resets, receipts) goes out through the owner's Gmail account (`GMAIL_USER` / `GMAIL_APP_PASSWORD`), in development and on the VPS. Mailpit is only used by tests. Gmail allows about 500 messages a day from a personal account (about 2,000 on Workspace), so inviting all 700–1,000 staff at once takes two days. M9 is still the plan before heavy use: a transactional provider and a sender on the club's domain.

- [ ] **M9.1 Live SMTP provider.**
  - A transactional provider (Brevo, Resend, Amazon SES or Hostinger mail) and a sender on the club's domain (`no-reply@<club-domain>`).
  - SPF, DKIM and DMARC published. `SMTP_URL` (`smtps://`, port 465 or 587) and `MAIL_FROM` set in production. Staging keeps Mailpit.
  - Done when: a receipt email and a reset link reach real inboxes at Gmail and Outlook, not spam, and the headers show SPF and DKIM `pass` (VPS guide §9).
- [ ] **M9.2 Receipt emails ready for donors.**
  - A branded HTML email (organisation name, logo, contact as reply-to) with a plain-text alternative, and the PDF attached as today.
  - Delivery state visible on the Receipts screen (queued, sent, failed with the reason). A job that fails all five attempts shows as failed to staff, not only in the logs (`job-dead-letter`), and can be sent again.
  - Bounces and complaints from the provider (webhook, signature verified) mark the donor's email as undeliverable, are audited, and are shown on the donor.
  - Done when: integration tests cover sent, failed and bounced, and a voided receipt is never sent.
- [ ] **M9.3 Password flows by live email.**
  - Forgot password: already implemented (single-use link, `PASSWORD_RESET_TTL_MINUTES` = 5). It gets the same branded template.
  - "Your password was changed" notice after a reset, a self-service change, or an administrator's reset, telling the user to contact an administrator if it wasn't them. A notice when two-step verification is reset.
  - Done (16 Dec, FE-002): administrators send a reset link by email instead of a temporary password, and a new user gets an invitation link, valid for 1 hour, to set their own.
  - Done when: integration tests check each email is queued with the right recipient and link, links are single-use and expire, and an unknown address still gets the same response (no account discovery).
- [ ] **M9.4 Monitoring.**
  - Failed and bounced emails counted on the dashboard for administrators.
  - Provider credentials included in the 90-day secret rotation (runbook §5).
