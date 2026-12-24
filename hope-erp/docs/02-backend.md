# 02 — Backend specification (Node.js 24 + Express 5)

## 1. Responsibilities
The API is the **only** component that talks to PostgreSQL, Valkey and object storage. It authenticates every request, authorizes every action, validates every input, and pushes slow work (PDFs, email, imports, image processing) to BullMQ workers.

Targets: p95 read < 120 ms, p95 write < 250 ms, OWASP ASVS Level 2.

## 2. Layout

```
apps/api/src/
├─ app.ts                  # express app + global middleware (see §4)
├─ server.ts               # http server, graceful shutdown (SIGTERM: stop accepting, drain, close pool/queues)
├─ worker.ts               # starts BullMQ workers (separate process)
├─ config/env.ts           # Zod-validated env; process exits on invalid config
├─ db/{client.ts, schema.ts (generated), tx.ts}
├─ middleware/{request-context,authenticate,authorize,csrf,validate,rate-limit,error}.ts
├─ modules/<feature>/{routes,controller,service,repository}.ts
│    features: auth, users, donors, campaigns, donations, payments, projects,
│              beneficiaries, allocations, receipts, reports, uploads, dashboard, exports, imports, jobs, audit
├─ jobs/{queue.ts, receipt.worker.ts, report.worker.ts, email.worker.ts, image.worker.ts, import.worker.ts, refresh-mv.job.ts}
├─ templates/{receipt.html, completion-report.html}
└─ lib/{crypto.ts, problem.ts, pagination.ts, money.ts, logger.ts, storage.ts, browser-pool.ts}
```

As built, the API lives in `backend/` (this spec calls it `apps/api`). Differences from the tree above:

- Modules added since: `lookups`, `impersonations`, `notifications`, `security`, `search`, `images` (the spec's `uploads`), `donor-portal`, `donor-access`, `donation-media`, `announcements`, `access` (data scope), `roles`, `vendors`.
- `jobs/` holds `queue.ts`, `processors.ts` and `email.worker.ts`. Without `VALKEY_URL` jobs run inside the API process; with it they are queued for `worker.ts`.
- Maintenance tasks scheduled by `server.ts`: `refresh-dashboard` (10 min), `sweep-impersonations` (1 min), `security-maintenance` (hourly), `purge-notifications` (hourly), `purge-uploads` (6 h).
- `lib/` also has `tokens.ts`, `mailer.ts`, `template.ts`, `csv.ts`, `dates.ts`, `words.ts`, `hibp.ts`, `quarantine-sweep.ts`, `once.ts` (idempotent creates), `safe-error.ts`, `whatsapp.ts`. `middleware/` also has `actor.ts`.

Layer rules: routes → controller → service → repository. Controllers parse/respond only. Services own transactions and business rules. Repositories contain Drizzle queries only. Nothing imports "upwards".

## 3. Environment variables (`config/env.ts`)

| Var | Example | Notes |
|---|---|---|
| `NODE_ENV` | `development` | |
| `PORT` | `8080` | |
| `DATABASE_URL` | `postgres://hope_app:…@localhost:5432/hope` | via PgBouncer in prod |
| `VALKEY_URL` | `redis://localhost:6379` | |
| `CORS_ORIGINS` | `http://localhost:3000` | comma-separated allow-list |
| `COOKIE_SECRET` | 32+ random bytes | |
| `JWT_PRIVATE_KEY` / `JWT_PUBLIC_KEY` | Ed25519 PEM | |
| `PASSWORD_PEPPER` | 32+ random bytes | |
| `FIELD_ENCRYPTION_KEY` | 32 bytes base64 | AES-256-GCM for PII / TOTP |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_REGION` | MinIO locally | |
| `MAIL_FROM`, `SMTP_URL` | Mailpit locally | SES/Resend in prod |
| `WHATSAPP_API_KEY` (also read as `whatsapp_api_key`), `WHATSAPP_API_URL` | optional | receipts on WhatsApp through Whatix; without the key the send window says it isn't set up. URL defaults to `https://whatix.brandmatrix.net/api/external/v1`; Whatix must allow the server's outgoing IP |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | optional | both or neither; win over `SMTP_URL`; sends from the Gmail address with `MAIL_FROM`'s display name (smtp.gmail.com:465) |
| `PORTAL_URL` | `http://localhost:3000` | links in emails |

Secrets come from a secrets manager in production. Never commit `.env`.

As built (`backend/src/config/env.ts`; the root `.env.example` documents every variable):

- `PORT` defaults to **8180** and the portal runs on **3200** locally, because 8080 and 3000 are taken on the development machine, and the HMS project on the same machine closes whatever holds 3100 when its browser checks start (moved 2026-12-07).
- `VALKEY_URL`, the `S3_*` group and a mail sender (`SMTP_URL`, or the Gmail pair) are optional outside production and required in production. The four `S3_*` connection values must be set together.
- JWT keys may be given as files: `JWT_PRIVATE_KEY_FILE` / `JWT_PUBLIC_KEY_FILE` (`npm run keys:generate`).
- Added since this table was written:

| Var | Notes |
|---|---|
| `LOG_LEVEL` | default `info`; `silent` in tests |
| `DATABASE_LISTEN_URL` | direct connection for the notification listener when `DATABASE_URL` goes through PgBouncer; defaults to `DATABASE_URL` |
| `SECURITY_ALLOWLIST` | addresses or CIDR networks that are never blocked automatically and skip the per-address rate limits |
| `HIBP_CHECK` | default `true` |
| `CLAMAV_URL` | `tcp://host:3310`, the virus scanner for uploaded PDFs. Required in production. Unset in development = PDFs are not scanned |
| `S3_SSE` | `AES256` or `aws:kms` for objects the API writes; empty means unset; never applied to browser upload links |
| `ORG_NAME`, `ORG_ADDRESS`, `ORG_CONTACT`, `ORG_LOGO_FILE` | printed on receipts and reports. `ORG_ADDRESS` defaults to the club's address; the logo defaults to `backend/src/templates/assets/hope-club-logo.png` |
| `ORG_FULL_NAME`, `ORG_EMAIL`, `ORG_PHONE`, `ORG_WEBSITE` | receipt wording, queries contact, footer and the stamp's number; default to the club's paper receipt (Hope Club Pakistan, Support@hopeclub.pk, +92-326-0666778, www.hopeclub.pk). Empty = default |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | optional, both or neither: Google sign-in for donors; redirect URI `<PORTAL_URL>/bff/donor-portal/auth/google/callback` |
| `MIGRATION_DATABASE_URL`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | read by the migrate and seed scripts, not by the API (development only) |

**One-off production scripts** (built into the API image by `backend/build.mjs`; run with
`docker compose … run --rm -T --no-deps api-a <script>`, see `deployment-hostinger.md`):

| Script | Does |
|---|---|
| `dist/create-super-admin.js <email>` | The first super admin, password on standard input. Validates the email, applies the password rules (length, breached-password check), and refuses with 409 once an active super admin exists. Source: `backend/scripts/create-super-admin.ts`, `src/modules/users/bootstrap.ts`. |
| `dist/prepare-storage.js` | Creates the file bucket and its CORS rule (uploads from `CORS_ORIGINS`) on the self-hosted store. Production never creates buckets by itself. `update.sh` runs it on every deployment. |

## 4. Middleware order (must not change)

1. `requestContext` — `x-request-id`, pino child logger, OTel span
2. `helmet` — CSP `default-src 'none'; frame-ancestors 'none'`, HSTS
3. `cors` — `origin: CORS_ORIGINS, credentials: true, methods: GET,POST,PATCH,DELETE`
4. `globalLimiter` — 300 req/min per user (or IP if anonymous)
5. `express.json({ limit: "100kb", strict: true })`, `cookieParser(COOKIE_SECRET)`
6. `authenticate` — verify access JWT from `__Host-hope_at`; sets `req.user = { id, role, sid, mfa }`
7. `csrf` — on POST/PATCH/DELETE: header `x-csrf-token` must equal cookie `__Host-hope_csrf`, and `Origin` must be in the allow-list
8. per-route `authorize(...perms)` then `validate({ params, query, body })`
9. `notFound`, `errorHandler`

`app.disable("x-powered-by")`; `app.set("trust proxy", 1)`.

Added around this order without changing it (`backend/src/app.ts`):

- The OpenTelemetry span in step 1 is not built.
- `/healthz` is answered after `cors`, before any limit.
- **4a** `securityGuard`, before `globalLimiter`: refuses blocked addresses from an in-memory list and classifies every response for security monitoring after it is sent.
- **5** also `express.text` for `/v1/imports/spreadsheet` (CSV, up to 5 MB).
- **5a** `inspectAuthPayload` on `/v1/auth` and `/v1/donor-portal/auth`, after body parsing: attack payloads in the email, code, ticket and token fields block the sender.
- **6** `authenticate` accepts a token only while its sign-in is live (`auth/live-session.ts`, cached 15 s).
- `globalLimiter` and the per-address sign-in limit skip addresses in `SECURITY_ALLOWLIST`; per-account limits still apply.

## 5. Authentication

| Item | Spec |
|---|---|
| Password hash | argon2id `m=65536, t=3, p=1` + pepper (HMAC-SHA256 of password with `PASSWORD_PEPPER` before hashing). Min length 12, max 128. Reject passwords found in HIBP (k-anonymity API) at set/reset. |
| Access token | JWT EdDSA, TTL 15 min, claims `sub, role, sid, mfa`. Cookie `__Host-hope_at`: httpOnly, Secure, SameSite=Lax, Path=/ |
| Refresh token | 32 random bytes base64url; store `sha256` in `refresh_sessions`; TTL 7 days, idle 12 h; cookie `__Host-hope_rt` (Path=/). **Rotate on every use.** |
| Reuse detection | Presenting an already-revoked refresh token revokes the whole `family_id`, writes audit `AUTH_REFRESH_REUSE`, returns 401. |
| MFA | TOTP (otplib) mandatory for **every role** (`app.roles.mfa_required`, all true since migration 0029; new roles default to true); codes and sign-in tickets are single-use (migrations 0027–0028); a code is accepted up to 15 s after the authenticator replaced it and the next one up to 15 s early (`TOTP_TOLERANCE_SECONDS`, for clock differences); secret encrypted with `FIELD_ENCRYPTION_KEY`; 10 recovery codes stored as argon2 hashes. Login returns `{ mfaRequired: true, ticket }` (5-min signed ticket) before session issue. |
| Lockout | 5 failed logins → `locked_until` = now + exponential (1, 2, 4… max 15 min). Same response body and similar timing for unknown email. |
| Login rate limit | 5 per 15 min per `ip+email`, plus 50 per 15 min per IP. |
| Password reset | Single-use token (sha256 stored), 5-min TTL (`PASSWORD_RESET_TTL_MINUTES`), emailed link; on success revoke all sessions. |
| Logout | Revoke current refresh session, clear cookies. `POST /auth/logout-all` revokes all user sessions. |

Reference — refresh rotation:

```ts
export async function rotateRefresh(rawToken: string, ctx: ReqCtx) {
  const hash = sha256(rawToken);
  return db.transaction(async (tx) => {
    const [s] = await tx.select().from(refreshSessions)
      .where(eq(refreshSessions.tokenHash, hash)).for("update");
    if (!s || s.expiresAt < new Date()) throw unauthorized();
    if (s.revokedAt) {
      await tx.update(refreshSessions).set({ revokedAt: new Date() })
        .where(and(eq(refreshSessions.familyId, s.familyId), isNull(refreshSessions.revokedAt)));
      await audit(tx, { action: "AUTH_REFRESH_REUSE", actorId: s.userId, ip: ctx.ip });
      throw unauthorized("Session revoked");
    }
    await tx.update(refreshSessions).set({ revokedAt: new Date() }).where(eq(refreshSessions.id, s.id));
    const next = randomBytes(32).toString("base64url");
    await tx.insert(refreshSessions).values({
      userId: s.userId, familyId: s.familyId, tokenHash: sha256(next),
      expiresAt: addDays(new Date(), 7), userAgent: ctx.ua, ipAddress: ctx.ip,
    });
    const user = await usersRepo.byId(tx, s.userId);
    if (!user?.isActive) throw unauthorized();
    return { refresh: next, access: await signAccess(user, s.familyId) };
  });
}
```

## 6. Authorization (RBAC)

Check **permissions**, never role names, in routes.

| Permission | admin | assistant_manager | finance | project_manager | viewer |
|---|:-:|:-:|:-:|:-:|:-:|
| `donors:read` | ✔ | ✔ | ✔ | ✔ | ✔ |
| `donors:write` | ✔ | ✔ | ✔ | ✔ | |
| `donations:write` | ✔ | ✔ | ✔ | ✔ | |
| `payments:write` | ✔ | ✔ | ✔ | ✔ | |
| `payments:reverse` | ✔ | ✔ | ✔ | | |
| `projects:read` | ✔ | ✔ | ✔ | ✔ | ✔ |
| `projects:write` | ✔ | ✔ | | ✔ | |
| `allocations:write` | ✔ | ✔ | ✔ | ✔ | |
| `allocations:reduce` | ✔ | ✔ | ✔ | | |
| `records:remove` | ✔ | ✔ | ✔ | | |
| `receipts:issue` | ✔ | ✔ | ✔ | ✔ | |
| `receipts:void` | ✔ | ✔ | ✔ | | |
| `reports:generate` | ✔ | ✔ | | ✔ | |
| `exports:run` | ✔ | ✔ | ✔ | ✔ | |
| `users:manage` | ✔ | | | | |
| `settings:manage` | ✔ | ✔ | | | |
| `audit:read` | ✔ | ✔ | | | |
| `security:manage` | | | | | |
| `announcements:manage` | ✔ | ✔ | | | |
| `roles:manage` | | | | | |
| `vendors:manage` | ✔ | ✔ | | | |
| `media:review` | ✔ | ✔ | | | |
| `projects:message` | ✔ | ✔ | | ✔ | |

The `admin` role is labelled **Manager Operations** since migration 0043 (its code is unchanged).

As built, this matrix is **data**: `app.roles`, `app.permissions`, `app.role_permissions` (migration 0007), read through a 5-second cache (`modules/lookups/catalog.ts`) and served to the portal by `GET /v1/lookups`. The table above is the seeded starting point. Permission codes stay in code (`packages/shared/src/constants.ts`); start-up fails if the database lacks one.

A fifth role, `super_admin` (`roles.is_super`), holds every permission and is the only role with `security:manage` and `roles:manage`. It is hidden from everyone else (Users, role lists, audit log; requests about one answer 404), and only a super admin can grant or remove it (API check plus trigger `users_guard_super_role`).

`authorize()` additionally returns 403 `mfa-required` if the role requires two-step verification (every role, since migration 0029) and `req.user.mfa !== true`. Such a session cannot be refreshed either (401), and the portal sends the user to sign in again with `?reason=two-step`, where the authenticator set-up follows.

**Assistant Manager (migration 0066; owner's decision, 23 Dec 2026).** An appointment, not a role an account is given. `PATCH /admin/users/:id {assistantManager}` (`users:manage`) sets or clears `users.assistant_since`; the account keeps its own `users.role`. The generated column `users.effective_role` is the role that counts: tokens, permissions, data scope and notifications all use it. `role` still says which colleagues share a person's records. The change signs the person out everywhere and is audited (`ASSISTANT_APPOINTED`, `ASSISTANT_REMOVED`). Refused for oneself (403), for a closed account and for a role that already manages users (422). Deactivating the account, or giving it a role that manages users, ends it. `settings:manage` (lookups, project serials, spreadsheet import) was split from `users:manage` so an assistant has it.

**Which records a role sees (data scope, migrations 0043 and 0066; owner's rules, 4 and 23 Dec 2026).** `roles.data_scope` is `all`, `role` or `own`. `role` means the records added by anyone with the same role. The super admin is always `all` (check `roles_super_sees_all`); so are Finance (`0054`), Manager Operations and Assistant Managers (`0066`). Project managers are `role`: they see each other's records. Viewers, and any new role, are `own`. A super admin changes it on Admin → Roles (`GET /admin/roles`, `PATCH /admin/roles/:code {dataScope}`, permission `roles:manage`, audit `ROLE_SCOPE_CHANGED`). The rule lives in one module, `modules/access/scope.ts` (`scopeOf(req)`, `assertInScope`, `assertOwnsDonor`), and applies in the API, never only in the portal:
- A donation and everything on it (payments, receipts, allocations, photos and videos) belongs to whoever recorded the donation (`donations.created_by`); a donor to whoever added it (`donors.created_by`).
- `own`, described below; with `role`, "the caller's" means the caller's and their colleagues' (`RecordScope.ownerIds`, also colleagues who left): lists, detail pages, exports, ⌘K search and donor timelines hold only the caller's donations and what hangs off them. Reading or changing anyone else's answers 404 `not-found`, before any transaction.
- Donors stay shared by name and code (anyone can record a donation for any donor). Email and phone are returned only for the donor's owner (`Donor.mine`); a full-email or full-phone search matches only the caller's donors; edit and remove answer 403 for anyone else. A receipt shows the donor's address only to the donor's owner (`Receipt.donorHasEmail` says whether it can be emailed).
- **A phone number is required when staff add a donor** (`donorCreateSchema`, since 2026-12-07). `PATCH /donors/:id` can change it but refuses `null` or `""` (422 "Enter the donor's phone number"); a PATCH that leaves `phone` out is accepted, so donors recorded earlier without one (online sign-ups, imports, old records) stay editable through the API. The database column stays nullable.
- Projects, beneficiaries, campaigns, lookups and completion reports are shared. On a project page the funding sources (`GET /allocations?projectId=`) are the caller's own; the project's totals are the whole club's.
- Dashboard: money figures from the caller's own donations, worked out live (`asOf` is now); the project pipeline and families served are the club's.
- Audit log: history of donors and money records shows only for the caller's own records or entries the caller made; other tables as before.
- Notifications: about a donor, donation, payment or import only when it is the caller's; projects, online donor registrations and anomalies as before.
- Impersonation: only a role that sees `all` may open a read-only view (a super admin always may act). Inside a view the scope is the viewed user's, and a donor or donation created in a super admin's write view belongs to the viewed user (`ownerOf(req)`); the audit entry still names the super admin.

Object-level rules enforced in services:
- Receipt can be issued only if `donation.amount_paid > 0` and no non-voided receipt exists.
- Voided receipts cannot be emailed or downloaded as valid.
- Projects with status `completed` or `cancelled` cannot receive new allocations.
- A completion report requires status `completed` and ≥ 1 `after` image.
- Users cannot change their own role or deactivate themselves.
- **Project status needs funds** (owner's rules, 29 Nov 2026; `packages/shared/src/project-rules.ts`, enforced in `projects/service.ts` when the status changes). "Funds" are the donations allocated to the project.
  - A new project is created as `planned` or `cancelled`.
  - `in_progress` needs at least one allocation.
  - `funded` needs an estimated cost, and allocations that reach it.
  - `completed` needs an estimated cost and at least one allocation. With less allocated than the estimate it also needs `completionReason` (10 to 1,000 characters), else 422 `completion-reason-required`. The reason is stored in `projects.completion_note` and in an audit entry `PROJECT_COMPLETED_UNDERFUNDED` with the figures.
  - The checks run only when the status changes. `GET /projects/:id` also returns `allocatedReceived`: each allocation counted in the proportion its donation has been paid.

## 7. Validation & errors

- All inputs parsed with Zod schemas from `packages/shared`. Unknown keys are stripped.
- Express 5 `req.query` is a getter: replace via `Object.defineProperty(req, "query", { value: parsed })`.
- Error body (RFC 9457):

```json
{ "type": "https://api.hopeclub.org/problems/validation-failed", "title": "Validation failed",
  "status": 422, "detail": "…", "instance": "/v1/donations", "requestId": "…",
  "errors": [{ "path": "amount", "message": "Payment exceeds donation amount" }] }
```

| Source | Status | `type` slug |
|---|---|---|
| ZodError | 422 | `validation-failed` |
| PG `23505` unique_violation | 409 | `conflict` |
| PG `23514` check_violation from triggers | 422 | `payment-exceeds-donation` / `allocation-exceeds-donation` / `constraint-violated` |
| PG `23503` FK violation | 409 | `in-use` |
| not authenticated | 401 | `unauthorized` |
| no permission / MFA | 403 | `forbidden` / `mfa-required` |
| rate limited | 429 + `Retry-After` | `rate-limited` |
| anything else | 500 | `internal` (no detail leaked; full error in logs only) |

## 8. API catalogue (`/v1`)

Conventions: JSON only; camelCase fields; money as decimal strings; dates `YYYY-MM-DD`; lists use keyset pagination `?limit=20&cursor=…` (default 20, the portal's grid page; max 100) and return `{ data: [...], nextCursor: string|null }`. No offsets and no totals: every page is an index read of `limit + 1` rows, however deep (each list's sort order has an index, migrations 0020–0024).

| Method | Path | Permission | Notes |
|---|---|---|---|
| POST | `/auth/login` | public | `{email,password}` → cookies or `{mfaRequired,ticket}` |
| POST | `/auth/mfa` | public (ticket) | `{ticket,code}` → cookies |
| POST | `/auth/refresh` | refresh cookie | rotates |
| POST | `/auth/logout`, `/auth/logout-all` | session | |
| POST | `/auth/forgot-password`, `/auth/reset-password` | public | always 202 for forgot |
| GET | `/auth/me` | session | user + permissions list |
| GET | `/auth/sessions` · DELETE `/auth/sessions/:id` | session | |
| GET | `/donors?search=&country=&city=` | donors:read | trigram search when `search` set |
| POST | `/donors` | donors:write | server generates `donorCode` |
| GET / PATCH / DELETE | `/donors/:id` | donors:read / write / write | DELETE = soft delete (sets `deleted_at`); also needs `records:remove`; history kept |
| GET | `/donors/:id/timeline` | donors:read | donations, payments, receipts, allocations |
| GET | `/campaigns` · POST · PATCH `/campaigns/:id` | donors:read / donations:write | |
| POST | `/donations` | donations:write | header `Idempotency-Key: <uuid>` required; optional nested first payment, which also needs `payments:write` (403 otherwise, nothing written). `projectNameCode` / `projectTypeCode` keep what the donation was given for (a type is required when the name has types; migration `0059`). `warnIfDuplicate: true` → 409 `possible-duplicate` when the donor already has a donation of the same amount and date |
| GET | `/donations?status=&from=&to=&donorId=&campaignId=` | donors:read | |
| GET / PATCH | `/donations/:id` | donors:read / donations:write | PATCH cannot change `amount` below `amountPaid` or allocated total; `expectedRevision` as below |
| POST | `/donations/:id/payments` | payments:write | header `Idempotency-Key: <uuid>` required (one per opened payment form): a repeat returns the first payment with 200; the same key with a different payment, donation or person is 409 `idempotency-key-reused`. `warnIfDuplicate: true` → 409 `possible-duplicate` for the same amount and date, when no Transaction ID is given |
| PATCH | `/payments/:id` | payments:write | corrects `method`, `paymentDate`, `transactionRef`; `amount` is refused (422). 409 when reversed or while the donation has an active receipt |
| POST | `/payments/:id/reverse` | payments:reverse | `{reason}` |
| GET | `/projects?status=&area=&type=` | projects:read | |
| POST / PATCH | `/projects`, `/projects/:id` | projects:write | server generates `projectCode`; optional `vendorId` (a vendor that is switched on; `null` removes it). POST takes an optional `Idempotency-Key`: a repeat returns the first project |
| GET | `/vendors/options` | projects:read | `{id, vendorCode, name}` of the vendors that are switched on: all that staff without `vendors:manage` ever get. Never add a field here |
| GET | `/vendors?search=&active=` | vendors:manage | phone, picture, what is missing, number of projects |
| POST | `/vendors/image-uploads` | vendors:manage | `{slot: photo\|cnic_front\|cnic_back, mimeType, bytes}` → `{uploadUrl, key}`; the key goes into the vendor form |
| POST / GET / PATCH | `/vendors`, `/vendors/:id` | vendors:manage | name and phone required; POST takes an optional `Idempotency-Key` as projects do; opening one is audited (`VIEW`, once per person, address and 30 minutes, because the open page reloads itself for fresh image links); image links live 5 minutes; no DELETE, `isActive: false` instead |
| GET | `/projects/:id/funding` | projects:read | from `v_project_funding` |
| POST / PATCH / DELETE | `/projects/:id/beneficiaries[/:bid]` | projects:write | DELETE also needs `records:remove` |
| POST | `/projects/:id/images/presign` | projects:write | `{mimeType,bytes,stage}` → `{uploadUrl,key}` |
| POST | `/projects/:id/images/confirm` | projects:write | `{key,caption?}` → queues image job |
| PATCH / DELETE | `/projects/:id/images/:imageId` | projects:write | reorder / remove; DELETE also needs `records:remove` |
| POST | `/allocations` | allocations:write | `{donationId,projectId,amount}` |
| PATCH | `/allocations/:id` | allocations:write | `{amount}`, the new total; lowering it also needs `allocations:reduce`. There is no DELETE |
| POST | `/receipts` | receipts:issue | `{donationId, email?: boolean}` → 202 `{receiptId, jobId}` |
| GET | `/receipts?donationId=&status=` | receipts:issue | |
| POST | `/receipts/:id/email` | receipts:issue | |
| GET | `/receipts/:id/whatsapp` | receipts:issue | send-window preview: number (masked unless the caller added the donor), suggested caption, blocker, Whatix readiness and remaining daily people |
| POST | `/receipts/:id/whatsapp` | receipts:issue | `{sendId: uuid, caption}` → 200 `{receiptId, to, sentAt}`; always to the donor's number on file. Errors `whatsapp-*` (see `packages/shared/src/receipts.ts`) |
| POST | `/receipts/:id/void` | receipts:void | `{reason}` |
| GET | `/receipts/:id/download` | receipts:issue | 302 → 60-s signed URL |
| GET | `/receipts/:id/preview` | receipts:issue | rendered HTML (same template) |
| POST | `/projects/:id/completion-report` | reports:generate | 202 `{jobId}` |
| GET | `/projects/:id/completion-report/download` | projects:read | signed URL |
| GET | `/dashboard/summary` | donors:read | KPIs, monthly series, pipeline counts |
| GET | `/search?q=` | session | ⌘K: donors, projects, receipts (top 5 each, filtered by permissions) |
| POST | `/exports/:resource` | exports:run | streamed CSV/XLSX; formula-injection safe |
| POST | `/imports/spreadsheet` · GET `/imports/:id` · POST `/imports/:id/commit` | settings:manage | dry-run then commit |
| GET | `/jobs/:id` | session | `{state, progress, result?, error?}` |
| GET / POST / PATCH | `/admin/users[/:id]` | users:manage | incl. reset MFA |
| GET | `/admin/audit?table=&recordId=&from=&to=` | audit:read | |

Routes added since this table was written (all exist in `backend/src`):

| Method | Path | Permission | Notes |
|---|---|---|---|
| POST | `/auth/mfa/enroll` | public (ticket) | authenticator set-up at first sign-in: `{ticket, secret, otpauthUrl, qrCode}`; `qrCode` is the otpauth URL as an SVG `data:` URI (holds the secret: shown during setup only, never stored or logged) |
| POST | `/auth/reset-password/check` | public | `{token}` → `{expiresAt}`; read-only, does not use the link up |
| POST | `/auth/invite/check` | public | `{token}` → `{email, fullName, roleLabel, expiresAt}`; read-only. 422 `token` for an invalid, used or expired link |
| POST | `/auth/invite/accept` | public | `{token, password}` → same answer as `/auth/login` (an MFA ticket with `enrollmentRequired`, or session cookies). Uses up every other link of the user |
| POST | `/auth/change-password` | session | 10 attempts per 15 min per account |
| GET | `/lookups` | session | roles, permission matrix, payment methods, status labels |
| GET | `/payments` | donors:read | list |
| GET | `/allocations` | donors:read or projects:read | list |
| GET | `/receipts/:id` | receipts:issue | |
| GET | `/projects/:id/beneficiaries`, `/projects/:id/images` | projects:read | |
| GET | `/projects/:id/completion-report` · GET `…/preview` | projects:read / reports:generate | |
| GET | `/imports` | settings:manage | list of batches |
| POST | `/admin/users/avatar-uploads` | users:manage | signed upload link for a profile picture |
| POST | `/admin/users` | users:manage | **invites** (16 Dec 2026): `{email, fullName, role, avatarKey?}`, no password; emails a 1-hour link; `AdminUser.invitation` is `pending` |
| POST | `/admin/users/:id/resend-invite` | users:manage | new link, cancels the old one → AdminUser. 409 `invitation-accepted`, `user-inactive` |
| POST | `/admin/users/:id/reset-password` | users:manage | **no body**: emails a reset link (5 min) and signs the user out. 409 `invitation-pending`, `user-inactive` |
| POST | `/admin/users/:id/reset-mfa`, `/revoke-sessions` · GET `/admin/users/:id/sessions` | users:manage | |
| POST | `/admin/users/:id/impersonate` | users:manage | starts a view (15 min); super admin read and write, others read only |
| ANY | `/view-as/:id/…` | users:manage | the business routes run as the viewed user; `/auth/*` refused except `GET /auth/me` |
| POST | `/view-as/:id/end` | users:manage | |
| GET | `/notifications` · GET `/notifications/stream` | session | the caller's own bell; stream is Server-Sent Events, ids only; 404 inside a view |
| POST | `/notifications/read-all`, `/notifications/:id/read` | session | |
| GET | `/security/anomalies`, `/security/anomalies/:id/events`, `/security/blocks` | security:manage | |
| POST | `/security/anomalies/:id/resolve`, `/security/blocks`, `/security/blocks/:id/lift` | security:manage | audited |

**Vendor portal and review** (migration 0067; modules `vendor-portal`, `media-review`, `vendors/portal-access`; owner's decisions of 23 Dec 2026).

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/vendors/:id/portal-access` | vendors:manage | `VendorPortalAccess` |
| POST | `/vendors/:id/portal-access/code` | vendors:manage | one-time code, answered once; cancels an earlier one. 409 for a vendor who is switched off |
| DELETE | `/vendors/:id/portal-access` | vendors:manage | cancels the code, closes the account, signs the vendor out |
| POST | `/vendor-portal/auth/login`, `/auth/setup/check`, `/auth/setup`, `/auth/refresh`, `/auth/logout` | public | cookies `__Host-hope_vat`, `_vrt`, `_vcsrf`. One 401 for every refused sign-in; one 422 for every refused code; 5 tries |
| GET | `/vendor-portal/me`, `/projects`, `/projects/:id` | vendor | only projects with this `vendor_id`; anything else is 404 |
| POST | `/vendor-portal/projects/:id/uploads/presign` · `/uploads` | vendor | 409 `project-closed` for a cancelled project. Limits per vendor (429): 300 links an hour, 5 GB of links in 24 hours, 400 sent an hour (families included). Full (422 with the reason): 500 waiting for review, or 20 videos being prepared |
| DELETE | `/vendor-portal/uploads/:id`, `/families/:id` | vendor | own, and not decided yet; else 409 |
| POST | `/vendor-portal/projects/:id/families` | vendor | `Idempotency-Key`; 201, or 200 when repeated; 422 with 500 waiting |
| POST / GET | `/projects/:id/uploads/presign` · `/projects/:id/uploads` | projects:write | staff upload, photo or video; GET lists the caller's own that aren't approved. `/images/presign` and `/images/confirm` still work, for photos |
| DELETE | `/project-uploads/:id` | projects:write | own, not decided yet |
| GET | `/project-uploads?status=&projectId=` · `/family-submissions?…` | media:review | `pending` unless asked otherwise |
| POST | `/project-uploads/approve` · `/reject` | media:review | up to 50, all or none (409 when one is no longer waiting); a stage or caption can be corrected; a rejection needs a note |
| POST | `/family-submissions/:id/approve` · `/reject` | media:review | approving creates the beneficiary |
| GET / PATCH / DELETE | `/projects/:id/videos[/:videoId]` | projects:read / :write / + records:remove | approved videos |

**WhatsApp to a project's donors** (migration 0068; module `project-messages`; permission `projects:message`).

| Method | Path | Notes |
|---|---|---|
| GET | `/projects/:id/whatsapp` | donors in reach (`donorsOwned` rule for project managers), numbers, report, suggested texts |
| POST | `/projects/:id/whatsapp` | `Idempotency-Key`; saves the send and one recipient per donor, answers 201 |
| GET | `/projects/:id/whatsapp/messages` · `/project-messages/:id` | progress |
| POST | `/project-messages/:id/cancel` | the sender, or a role that sees all records; 409 otherwise |

`sender.ts` runs on the `whatsapp` queue (one at a time; every minute, and after each POST) and takes due rows of `project_message_recipients` with `SKIP LOCKED`. The recipient's id is Whatix's Idempotency-Key and never changes. Limit (429) and disconnected (503): waits. No answer: asked again with the same key, 5 times, then `unconfirmed`. `failed`, `partial` and `unconfirmed` are final. Just before each send it reads the donor, the allocation and the files again. Deactivating an account stops what it queued.

Notifications `media_submitted` and `families_submitted`: one per project for a series sent within an hour.

**Donation form and payment proofs** (migration 0062; modules `donation-form`, `donation-proofs`; owner's decisions of 22 Dec 2026). The staff routes also work inside a view, where the viewed user is the owner.

| Method | Path | Access | Notes |
|---|---|---|---|
| POST | `/donation-form/open` | public | `{token}` → the form's lists. 404 `donation-form-closed` here and on the next three when the link is switched off or replaced, or its owner is inactive or may no longer record donors and donations |
| POST | `/donation-form/phone` | public | `{token, phone}` → `{registered, greetingName}`. Any spelling of the number (`canonicalPhone`). Name partly hidden ("Ahmed K."), null when old records share the number. 20 per 15 min per address, 300 per hour per link |
| POST | `/donation-form/proof-uploads` | public | `{token, mimeType, bytes}` → `{uploadUrl, key}`; 20 per hour per address, 200 per link |
| POST | `/donation-form/submissions` | public | `Idempotency-Key`; 201 `{received}`, 200 when repeated. Stores a submission and notifies its owner; no donor or money record. 10 per hour per address, 100 per link |
| GET / POST | `/donation-form-link` | donors:write + donations:write | the caller's own link; POST makes a new one and closes the old |
| POST | `/donation-form-link/close` | donors:write + donations:write | |
| GET | `/donation-submissions?status=` · `/:id` · `/:id/proof/file` | donors:write + donations:write | own link's submissions, or all for a role that sees all records; `matches` names the registered donors it may belong to |
| POST | `/donation-submissions/:id/accept` | + payments:write | one transaction: donor (when new), donation, payment, proof; all belong to the link's owner. The phone number is matched again now. 409 `donor-choice-needed`, `possible-duplicate` |
| POST | `/donation-submissions/:id/reject` | donors:write + donations:write | `{note?}` |
| POST | `/donation-proof-uploads` | donations:write | `{mimeType, bytes}` → `{uploadUrl, key}`; the key goes into `POST /donations` (`proofKey`) or the next route |
| GET / POST | `/donations/:id/proofs` | donors:read / donations:write | at most 10 per donation |
| GET | `/donations/:id/proofs/:proofId/file` | donors:read | the file itself, inline; audited (`VIEW`, once per 30 min) |
| DELETE | `/donations/:id/proofs/:proofId` | donations:write + records:remove | for a file attached to the wrong donation |

**From the donor portal** (migration 0063; `donorRoute()`, donor CSRF token, no phone or details): GET `/donor-portal/donation-form` (the lists), POST `/donor-portal/donation-form/proof-uploads`, POST `/donor-portal/submissions` (`Idempotency-Key`), GET `/donor-portal/submissions` (the donor's own waiting and rejected ones, without the staff note). Such a submission belongs to the staff member who added the donor. If there is none, or that account is closed or may no longer record donations, only roles that see all records see it, and what it records belongs to whoever accepts it.

**Reference number** (owner's rule, 22 Dec 2026): `payment.transactionRef` is required on both donor forms. 409 `reference-already-used` when it is on a payment that is not reversed, or on a waiting submission, with the same method or the same amount. Compared without spaces, dashes and case; two forms sent at once wait for each other (advisory lock). Accept with `warnIfDuplicate` also asks when the number was recorded in the meantime. Staff forms keep their own rule: optional, unique per method.

**Retention** (owner's rule, 22 Dec 2026): maintenance task `purge-submissions`, every 6 hours, deletes submissions rejected more than 90 days ago and their proof. Backups keep them up to 14 days longer.

Proof files: JPEG, PNG or WebP (re-encoded to WebP) or PDF, at most 10 MB, checked by content. A PDF is kept as sent; one with scripts, a launch action or embedded files is refused. That is a plain-text check. **Every PDF is then scanned by ClamAV** (`src/lib/virus-scan.ts`, clamd's INSTREAM protocol), compressed parts included, for the public form, the donor portal and staff uploads. Infected: 422 at the upload field, the upload is deleted, and the log names what was found. Encrypted PDFs, also those that open without a password, and ones over ClamAV's limits are refused too, because they can't be checked. When the scanner doesn't answer within 20 seconds: 503 `virus-scan-unavailable`, also at the upload field, and no PDF is accepted; images still are. Files are served by the API with the session and data scope checked, never through a storage link, and donors don't see them.

**Donor portal** (migration 0030; module `donor-portal`, mounted at `/donor-portal`, outside the staff routes and not reachable inside a view). Donors are separate accounts (`app.donor_accounts`) with their own cookies and an access token of audience `hope-donor`; `donorRoute()` marks a route that needs a donor session, checked live on every request.

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/donor-portal/auth/config` | public | `{ google }` |
| POST | `/donor-portal/auth/register` | public | always 202; 10 per hour per address, 3 per hour per email |
| POST | `/donor-portal/auth/verify-email` | public | `{token, password}` → donor cookies; the link alone does not confirm |
| POST | `/donor-portal/auth/resend-verification`, `/auth/forgot-password` | public | always 202 |
| POST | `/donor-portal/auth/login` | public | 403 `email-not-verified` only after the right password; lockout as for staff |
| POST | `/donor-portal/auth/reset-password` | public | confirmed accounts only; signs out everywhere; how a Google account gets a password |
| POST | `/donor-portal/auth/check-link` | public | `{token, purpose: "reset" \| "verify"}` → `{expiresAt}`; read-only, does not use the link up; one 422 for every unusable link |
| POST | `/donor-portal/auth/refresh`, `/auth/logout` | donor refresh cookie | rotation and reuse detection as for staff |
| GET | `/donor-portal/auth/google/start`, `/auth/google/callback` | public | OAuth 2.0 code flow with PKCE; 404 / redirect when Google is not configured |
| GET | `/donor-portal/me`, `/donations`, `/donations/:id` | donor | only the signed-in donor's records; others answer 404 |
| GET | `/donor-portal/receipts/:id/download` | donor | 302 → 60-s signed URL; never a voided receipt |
| GET | `/donations/:id/media` | donors:read | staff: photos and videos shared with the donor |
| POST | `/donations/:id/media/presign`, `/media/confirm` | donations:write | photo ≤ 10 MB (re-encoded), video MP4/WebM ≤ 100 MB (kept as uploaded) |
| PATCH / DELETE | `/donations/:id/media/:mediaId` | donations:write | caption, order / remove |

**Donor accounts: one per mailbox, two ways to sign in** (migrations 0038–0040; `donor-portal/service.ts`). A donor signs in with a password, with Google, or both, and it is always the same account.

- Accounts are found by **mailbox** (`donors/contacts.ts` `canonicalEmail`, `mailboxLookup`), never by the address as typed: for Gmail, dots and `+tag` are ignored and `googlemail.com` equals `gmail.com`. The unique index `donor_accounts_mailbox_hash_uq` is the last line. Registration limits are counted per mailbox.
- **Registering an address that has a confirmed account** creates nothing and changes nothing: the owner gets an email saying how that account signs in (for a Google-only account: "Continue with Google", or "Forgot your password?" to set a password). **Google sign-in with an address that has a confirmed password account** adds Google to that account.
- **A password is added to a Google account** only through the emailed reset link.
- **An account nobody confirmed** belongs to whoever typed the address. Registering again replaces it whole. Google sign-in replaces its name, removes its password and ends its emailed links. "Forgot password" issues no reset link for it (the email points to registration), and a reset link never confirms an address.
- **Google is trusted only for addresses Google runs:** `@gmail.com` / `@googlemail.com`, or a Workspace account (the identity token's `hd` claim). For any other address `email_verified` was checked once, when that Google account was opened, and stays true after the address changes hands: sign-in is refused (403 `google-address-unconfirmed`, audit `DONOR_GOOGLE_REFUSED`, the sign-in page says to register with a password). An identity that already belongs to an account keeps working.
- **A different Google identity for an account's address** (the address has a new holder at Google) replaces the old one, removes the password and ends every session (audit `DONOR_GOOGLE_REPLACED`).
- **A deactivated account** stays closed: Google sign-in leaves it untouched, and registering the address again does nothing.

**Donor identity: phone numbers, setup codes, link requests, the journey** (migrations 0046–0049, owner's rules of 16 Dec 2026; modules `donor-portal` and `donor-access`).

- **One active donor per phone number.** Numbers are compared in one canonical form (`donors/contacts.ts` `canonicalPhone`: "0300 1234567", "+92 300 1234567" and "0092 300 1234567" are one number); unique index `donors_phone_hash_uq`. Staff adding or editing a donor onto a taken number get 409 with a field error on `phone` naming the donor that has it ("This phone number is already on donor DN-000007 (Name)"). Imports match an existing donor by email, then by phone (merge), and reject a second new donor with the same number in one file.
- **From 16 Dec 2026 on only** (owner's decision): active donors that already shared a number then keep it (`phone_shared_before_rule`, skipped by the unique index). Saving such a donor with its own number is allowed; nobody else may take the number; giving it a number of its own clears the mark. A portal account typing a number several records share gets 409 `phone-shared` (unless one of them has the account's address); an import row with such a number is rejected for staff to record by hand.
- **No donor record without a phone number.** A confirmed account (email link, reset, Google) is linked at once to the active record with its address, as before. Otherwise it stays unlinked (`DonorSession.state = "needs_phone"`, `donorId` null) and the portal asks for the phone number first. An unlinked account may use only `/me`, `/me/phone`, `/me/link-request/cancel`, the announcements and sign-out; every other donor route answers 403 `donor-not-linked`.
- **`POST /me/phone`**: no active record has the number → a donor record is made with the account's name, email and the number (no owner, `created_by` NULL; `donor_registered` notification), or the account's own record without a number gets it. The record with the number also has the account's confirmed address → linked at once. Otherwise → a link request (`donor_link_requests`, state `pending_confirmation`) and a `donor_link_request` notification on that donor; nothing of the record is shown until staff confirm. Refused with 409 on `phone`: `link-request-pending`, `phone-already-set`, `record-has-account`, `link-rejected` (staff rejected this account for that record before), `phone-shared` (several records shared the number before the rule). Rate limited as sign-in (5 per 15 minutes per account and address).
- **Setup codes.** Staff give a donor a one-time code (8 characters from `DONOR_ACCESS_CODE_ALPHABET`, shown once as `ABCD-EFGH`, stored as a keyed hash, 7 days, 5 wrong tries cancel it, a new code cancels the old one). With the Donor ID and the code the donor chooses a password (`/auth/setup`): an account with no email is created and linked (`activated_by_code_at`), or the record's existing account gets the new password and is signed out everywhere. A deactivated account is not reopened (409 when issuing). Requests from other accounts waiting for that record are cancelled. One 422 for an unknown Donor ID and a wrong, used, cancelled or expired code.
- **Sign-in with the Donor ID.** `/auth/login` takes `{identifier, password}`: an email address or a Donor ID ("DN-000123", "dn-123"). `email` is still accepted for older clients.
- **The journey** (`DonorDonationDetail.journey`): five steps (`DONOR_JOURNEY_STEPS`, labels from status kind `donor_journey_step`) and the events, oldest first: donation, payments (not reversed), receipts (not voided), allocations, the funded projects' status changes from this donation's allocation on (`project_status_history`, written by a trigger), photos and videos per day, completion reports. `DonorDonation.currentStep` is the last step reached.
- **Completion report, donors' copy.** Generating a report renders two PDFs: the staff one and `<reportNo>-donor.pdf` without the "Funded by" names. Donors download the copy of a project their donation funds. Reports generated before 16 Dec 2026 have no donors' copy until generated again.

| Method | Path | Access | Notes |
|---|---|---|---|
| POST | `/donor-portal/auth/setup/check` | public | `{donorCode, code}` → `{fullName, expiresAt}`; does not use the code up, but a wrong code counts |
| POST | `/donor-portal/auth/setup` | public | `{donorCode, code, password, confirmPassword}` → donor cookies + `{donor}` |
| POST | `/donor-portal/me/phone` | donor (linked or not) | `{phone}` → `DonorSession` |
| POST | `/donor-portal/me/link-request/cancel` | donor (linked or not) | withdraws a waiting request → `DonorSession` |
| GET | `/donor-portal/projects/:id/completion-report` | donor | 302 → 60-s signed URL of the donors' copy; 404 unless the donor's donation funds the project and the copy exists |
| GET | `/donors/:id/portal-access` | donors:read | `DonorPortalAccess`: status (`none`, `code_issued`, `pending`, `active`, `inactive`), account, live code, waiting requests and `canManage` (only for the donor's owner with donors:write; the email only for the owner) |
| POST | `/donors/:id/portal-access/code` | donors:write + owner | 201 `DonorAccessCodeIssued`, shown once (`no-store`) |
| POST | `/donors/:id/portal-access/code/revoke` | donors:write + owner | 204; idempotent |
| GET | `/donor-link-requests` | donors:write | `?status=` pending (default), confirmed, rejected, cancelled or all; keyset pages of 20; only donors the reader owns |
| POST | `/donor-link-requests/:id/confirm` | donors:write + owner | links the account; other waiting requests for the record are rejected; 409 once decided |
| POST | `/donor-link-requests/:id/reject` | donors:write + owner | `{note?}` shown to the donor |

**Announcements to donors** (migration 0037; module `announcements`). Permission `announcements:manage`: super admin and admin.

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/announcements` | announcements:manage | `{ data, audience }`: newest first, at most 100; each with `status` (`live`, `expired`, `withdrawn`), `readCount`, `authorName` (null when a super admin wrote it and the reader is not one); `audience` = donor accounts that can sign in |
| POST | `/announcements` | announcements:manage | `{title, body, expiresOn?}`: published at once. Title 3–120, body 1–4,000 characters of plain text; `expiresOn` (last day shown, club time zone) is today or later |
| PATCH | `/announcements/:id` | announcements:manage | corrects the wording or the last day; read marks stay; 409 once withdrawn |
| POST | `/announcements/:id/withdraw` | announcements:manage | stops showing it; kept on record; cannot be undone. No DELETE |
| GET | `/donor-portal/announcements` | donor | `{ data, unreadCount }`: the live ones (not withdrawn, not past their last day), at most 50, with the donor's own `read` flag. Never the author or figures |
| POST | `/donor-portal/announcements/:id/read`, `/announcements/read-all` | donor | the donor's own read marks (donor CSRF token); 404 for one that is not live |

**Lookups and the tracking sheet's fields** (migration 0032):

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/admin/lookups/:list` | settings:manage | `:list` = `project_names`, `payment_methods`, `project_types`, `donation_sources`; inactive entries included |
| POST | `/admin/lookups/:list` | settings:manage | `{label, projectCode?, serialSeries?, bankName?, accountTitle?, accountNumber?, details?}`; `project_types` needs `projectCode`; the code is made from the label; 409 for a name already in the list (for a type: in its project) |
| GET | `/admin/project-series` | settings:manage | the FH, FM and FS serials: last number used, highest number in the system, next serial (`project-serials.md`) |
| PATCH | `/admin/project-series/:code` | settings:manage | `{lastNumber}` for `H`, `M` or `S`; 422 below a number a project already has; audited `PROJECT_SERIES_SET` |
| PATCH | `/admin/lookups/:list/:code` | settings:manage | label, `isActive`, `sortOrder`, bank details, and `projectCode` to move a type to another project. No DELETE: entries are switched off |

`GET /lookups` also returns the active `projectNames`, `projectTypes` and `donationSources`, and status kinds `gender` and `payment_mode`. `POST /donations` accepts `beneficiaryName`, `notes`, `paymentMode`, `source`, `referenceCode`, `receivedVia` and `projectId` (the whole donation is allocated to that project in the same transaction; needs `allocations:write` as well). A donation returns `recordNo` (sequence from 1, migration `0045`), `projects`, `paidVia`, `receiptNo`, `sourceLabel` and `recordedBy` (null when the recorder is a super admin and the reader is not). `GET /donations` filters by `recordNo` and `source`. Donors have `gender`. The project form picks Title and Type from the lookups; since migration `0055` the API checks them whenever either changes: a title from the list takes one of its own types (none if it has none), while a title outside the list keeps accepting any type.

**Edit conflicts** (migration `0061`). Donors, donations, payments, projects and vendors return `revision`. A PATCH may send the one its form was opened with as `expectedRevision`; if the record was changed since, the answer is 409 `record-changed` and nothing is saved. Payments and allocations don't raise a donation's or project's revision. Without `expectedRevision` the last save wins.

**Rules that hold across modules** (logic test of 29 Nov 2026; `backend/test/integration/logic-rules.test.ts`):

- **A payment cannot be reversed while the donation has an active receipt** → 409 naming the receipt. The receipt is voided first.
- **A Funded or Completed project keeps its money:** `PATCH /allocations/:id` refuses a reduction that would leave the project's allocations below its estimated cost → 422 `project-needs-funds`. Planned, In progress and Cancelled projects can give money back. Move the project back first to take money out.
- **Payment mode agrees with the payment:** `full` needs a first payment equal to the donation, `installment` a smaller one; a pledge has none. `PATCH` to `full` needs a fully paid donation. → 422 on `paymentMode`.
- **A Transaction ID is unique among payments that are not reversed** (index `payments_txref_active_uq`, migration 0035): a reversed payment's ID can be recorded again.
- **A new payment** needs a Paid Via entry that is switched on, and a date of payment that is not in the future (one day of slack for time zones).
- **Every route** refuses a NUL character in params, query or body with 422 (`middleware/validate.ts`); before, it reached PostgreSQL and came back as a 500.

Differences from the table above:

- `DELETE /allocations/:id` is **not implemented** (allocations are never deleted; see build plan M4.4).
- `GET /search` also searches by a full donor email or phone number through the blind index; partial matches inside an address do not work, because donor contacts are encrypted.
- `GET /v1/openapi.json` and `npm run openapi` are not built yet (build plan M1.5).

The OpenAPI 3.1 document is generated from Zod (`zod-openapi`) at `GET /v1/openapi.json` (non-production) and written to `packages/shared/openapi.json` by `npm run openapi`.

## 9. Core flows

### Create donation (atomic + idempotent)
```ts
export async function createDonation(input: CreateDonation, key: string, actor: Actor) {
  return withAuditTx(actor, async (tx) => {            // sets app.user_id / app.client_ip
    const existing = await tx.query.donations.findFirst({ where: eq(donations.idempotencyKey, key) });
    if (existing) return existing;                      // replay → same result
    const donor = await tx.query.donors.findFirst({ where: and(eq(donors.id, input.donorId), isNull(donors.deletedAt)) });
    if (!donor) throw notFound("Donor");
    const [d] = await tx.insert(donations).values({ ...mapDonation(input), idempotencyKey: key, createdBy: actor.id }).returning();
    if (input.payment) await tx.insert(payments).values({ donationId: d!.id, ...mapPayment(input.payment), recordedBy: actor.id });
    return d!;
  });
}
```
Handle the race where two requests with the same key both miss the lookup: catch 23505 on `idempotency_key` and return the existing row.

### Receipt
1. Service tx: verify rules → `SELECT app.next_receipt_no(current_date)` → insert receipt row with `status='issued'`, placeholder `storage_key` = intended key, `sha256` = empty bytea → commit → enqueue `receipts` job → 202.
2. Worker: render `templates/receipt.html` (escaped), headless Chromium with **all network requests aborted**, PDF A4 → PUT private object (SSE) → update `sha256` → if requested enqueue email.
3. Jobs: `attempts: 5`, exponential backoff 30 s, failed jobs to dead-letter + alert.

Receipt fields (from existing HOPE Club receipt): receipt no, issue date, donor name, email, city, country, amount (figures + words), currency, payment method, transaction ref, payment date, purpose/project, authorised-by, organisation logo & details.

### Completion report
Fields: project code/title/type, address, Google Maps link, latitude/longitude, deployment area, representative, installation/completion dates, families served, donor name(s), before/after images, summary.

### Image upload
presign (validate mime and size, 5-min expiry, `quarantine/` prefix) → client PUT → confirm → worker: magic-byte check, `sharp` re-encode (strips metadata), WebP variants 400/1200/2560 px under `projects/<id>/<random folder>/`.

Since migration `0067` project photos and videos are first a `project_uploads` row: `processing` → `pending` (or `failed`, with the reason) → `approved` or `rejected`. Approving inserts the `project_images` or `project_videos` row with the same id and files. Every reader (staff, donor portal, completion report) uses those two tables only, so nothing unapproved can be read by them.

The upload's id is made by the server; `source_key` (migration `0069`) is the address the browser uploaded to, and makes a repeated report one upload. The upload link works for a while, so a file that is withdrawn and sent again gets a new id: a decision never reaches a file the reviewer didn't see. Every worker run stores its files in a folder of its own.

Videos have their own queue, `videos`, one at a time. `lib/video.ts` runs FFmpeg (in the worker image) on a local copy: container recognised by content, `file` protocol only, 15 minutes at most, H.264 MP4 without metadata, plus a still picture. Over 4096 x 2304 pixels is refused, the film is cut at the length the file states, FFmpeg gets no settings or keys from the worker, and the live worker has at most 4 GB of memory. Without FFmpeg (a developer's PC) a video ends as `failed` with that reason; photos work.

## 10. Security checklist (OWASP Top 10 2025)

- A01 Access control: every route has `authorize`; lint/test enumerates router and fails if missing; object-level checks; UUID ids.
- A02 Misconfiguration: env validated at boot; no stack traces to clients; container non-root, read-only FS.
- A03 Supply chain: `npm ci`, `npm audit` for high and critical advisories in CI. Not built: `npm audit signatures`, Renovate, SBOM, Trivy scan.
- A04 Crypto: TLS only, argon2id, EdDSA JWT, AES-256-GCM for PII.
- A05 Injection: Drizzle / `sql` template only; templates auto-escape; CSV cells starting with `= + - @ \t \r` prefixed with `'`.
- A06 Insecure design: DB constraints/triggers for money; idempotency; void-not-delete.
- A07 Auth failures: MFA, lockout, rate limits, rotation + reuse detection.
- A08 Integrity: CI-only deploys, PDF sha256, append-only audit. Not built: signed images (the server builds its own).
- A09 Logging: pino redact `req.headers.cookie`, `req.headers.authorization`, `*.password`, `*.code`, `*.token`, `*.totp`; mask email/phone.
- A10 Exceptions: central error handler, fail-closed, timeouts (`server.requestTimeout = 30s`), graceful shutdown.

## 11. Performance

> As built: production has no PgBouncer (settings stay transaction-local all the same). Reference data is cached in the API process for a few seconds, not in Valkey. Exports read keyset pages of 100 rows, not a server-side cursor. ETags are not built.

- Pool max 10 per instance; PgBouncer in prod (transaction mode → only transaction-local `set_config`).
- Keyset pagination with HMAC-signed cursors.
- Dashboard reads `mv_dashboard_monthly`; Valkey caches reference data (campaigns, project types) 5 min, invalidated on write.
- Exports stream from a server-side cursor; never load full tables into memory.
- ETag on GET lists/dashboard.

## 12. Testing requirements
- Integration tests use Testcontainers `postgres:18` with `db/migrations` applied.
- For each route: happy path, 401, 403 (wrong role), 422 (invalid body).
- Money: partial payment, overpayment 422, over-allocation 422, concurrent allocations (one must fail), idempotent replay returns same id.
- Auth: lockout, refresh rotation, reuse detection revokes family, MFA required for finance.
- Receipts: number sequence, one active per donation, void requires reason.
