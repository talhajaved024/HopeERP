# HOPE Club ERP — Donation & Project Workflow System

Staff portal that replaces HOPE Club's spreadsheets for:
**Donor → Donation → Payment → Receipt → Project Allocation → Project Completion → Completion Report**.

You are building it from the specs in `docs/`. Read the relevant spec **before** writing code for a module.

> **As built (updated 2026-12-22).** The system is live at `https://hope.brandmatrix.net` (`docs/deployment-hostinger.md`). This file is the original specification pack. The code lives one level up, in the repository root:
>
> | This file says | Actual |
> |---|---|
> | `apps/api` | `backend/` (`@hope/api`) |
> | `apps/portal` | `front-end/` (`@hope/portal`) |
> | `packages/shared` | `packages/shared/` (root) |
> | `db/migrations` | `hope-erp/db/migrations/` (`0001`–`0066`) |
> | api :8080, portal :3000 | api **:8180**, portal **:3200** |
> | MinIO | Versity Gateway on :9000 (same S3 API) |
> | PostgreSQL from compose | the local PostgreSQL 17 service; tests use a throwaway `postgres:18` container |
> | `npm run openapi` | not built (M1.5) |
> | `npm run test:e2e` needs the dev stack | starts its own disposable stack on :8190 / :3190. Runs beside `npm run dev` only with `NEXT_DIST_DIR=.next/e2e` (root `AGENTS.md` §6) |
> | Node.js 24 | Node 26 (development machine, CI) |
> | PgBouncer | not used |
>
> Read the root `README.md` for setup and commands, and the root `app_context.md` for the dated log of every change. Every change gets an entry there.

## Where things are specified

| Need | Read |
|---|---|
| What to build next, acceptance criteria | `docs/04-build-plan.md` |
| UI, design tokens, screens, frontend security | `docs/01-frontend.md` |
| API, auth, RBAC, endpoints, workers | `docs/02-backend.md` |
| Tables, constraints, triggers, indexes | `docs/03-database.md` + `db/migrations/0001_init.sql` |
| App-specific rules | `apps/portal/CLAUDE.md`, `apps/api/CLAUDE.md` |

If a spec is silent or contradicts another, **stop and ask** — do not invent business rules about money, receipts, or permissions.

## Stack (pinned decisions — do not swap libraries without asking)

- **Monorepo:** npm workspaces — `apps/portal`, `apps/api`, `packages/shared`
- **Frontend:** Next.js 16 (App Router) + React 19, TypeScript strict, Tailwind CSS v4, shadcn/ui (Radix), TanStack Query v5, TanStack Table v8 + Virtual, React Hook Form + Zod, Motion, Recharts, cmdk, Sonner, nuqs
- **Backend:** Node.js 24 LTS, Express 5, TypeScript strict, Zod 4, Drizzle ORM on `pg`, argon2, jose, otplib, helmet, cors, rate-limiter-flexible, BullMQ, pino, Playwright (PDF rendering), sharp
- **Data:** PostgreSQL 18 (schema compatible with 16+), PgBouncer, Valkey (Redis-compatible), S3-compatible storage (MinIO locally)
- **Tests:** Vitest, Supertest, Testcontainers, Playwright (E2E), Testing Library, MSW

## Repository layout

```
.
├─ CLAUDE.md
├─ docs/                     # specs (source of truth for requirements)
├─ db/migrations/            # raw SQL migrations — SOURCE OF TRUTH for schema
├─ packages/shared/          # Zod schemas + generated OpenAPI types shared by both apps
├─ apps/api/                 # Express API + workers
└─ apps/portal/              # Next.js staff portal
```

## Commands

```bash
docker compose up -d                 # postgres:18, valkey, minio, mailpit
npm install
npm run db:migrate                   # db/bootstrap/roles.sql (once) then db/migrations/*.sql in order
npm run db:introspect                # drizzle-kit pull → apps/api/src/db/schema.ts (never hand-edit)
npm run dev                          # api :8080, portal :3000
npm run typecheck && npm run lint && npm test
npm run test:e2e                     # Playwright, needs dev stack running
npm run openapi                      # regenerate packages/shared/src/api.d.ts
```

Before declaring any task done, run: `npm run typecheck && npm run lint && npm test`.

## Non-negotiable rules

### Money & records
- Money is `numeric(14,2)` in DB and **decimal strings** in JSON (`"150000.00"`). Never use JS floats for stored amounts; use `decimal.js` for arithmetic.
- Every amount carries a `currency` (ISO-4217). Never convert currencies implicitly.
- Never DELETE donations, payments, allocations, receipts. Payments are **reversed**; receipts are **voided with a reason**.
- Payment / allocation limits are enforced by DB triggers. Do not remove or bypass them; map their `check_violation` (SQLSTATE 23514) to HTTP 422.
- Receipt numbers come only from `app.next_receipt_no()` called **inside the same transaction** as the receipt insert.
- Every write transaction must first run `SELECT set_config('app.user_id', $1, true), set_config('app.client_ip', $2, true)` so the audit trigger records the actor.

### Security
- Auth tokens live only in `httpOnly` `__Host-` cookies. Never in localStorage, sessionStorage, or JS-readable state.
- Every API route declares `authorize(<permission>)` and `validate({...})`. A route without both is a bug.
- SQL only through Drizzle or the `sql` tagged template. No string-concatenated SQL, ever.
- No `dangerouslySetInnerHTML` (ESLint enforced). No secrets in code, logs, or `NEXT_PUBLIC_*` vars.
- Never log cookies, auth headers, passwords, TOTP codes, tokens; mask emails/phones.
- Buckets are private; files are served only via short-lived signed URLs.

### Code conventions
- TypeScript `strict` + `noUncheckedIndexedAccess`. No `any` (use `unknown` + Zod).
- Zod schemas live in `packages/shared` and are reused by portal forms and API validation.
- Errors from the API use RFC 9457 `application/problem+json`.
- Feature folders: `apps/api/src/modules/<feature>/{routes,controller,service,repository,schemas}.ts`, `apps/portal/src/features/<feature>/{api,schemas,components,hooks}`.
- File names kebab-case; React components PascalCase; DB columns snake_case; JSON fields camelCase.
- Keep functions small; business logic in services, never in controllers or React components.

### Database changes
- Add a **new** numbered file in `db/migrations/` (e.g. `0002_add_x.sql`). Never edit an applied migration.
- After a migration, run `npm run db:introspect` to regenerate the Drizzle schema.
- Index every new foreign key. Use `CREATE INDEX CONCURRENTLY` for indexes on existing tables.

## Team (since 2026-12-16)

Two coding agents work on this project. The process is in `team/README.md`.

- **Claude Code**: project manager and team lead, lead senior backend developer, database
  administrator. Owns `backend/`, `hope-erp/db/`, `packages/shared/` (the API contract), the specs and
  build plan, and reviews Codex's work.
- **Codex**: lead front-end developer. Owns `front-end/`. Its context is the root `AGENTS.md` and
  `front-end/AGENTS.md`.
- For a new feature, Claude settles the owner's decisions, builds and tests the backend, then writes a
  handoff `team/handoffs/FE-NNN-<slug>.md` (from `_TEMPLATE.md`, listed in `team/handoffs/README.md`).
  The owner gives it to Codex. Codex fills in the report at the bottom, and Claude reviews it against
  the acceptance criteria.
- Claude doesn't write front-end feature code itself any more. Front-end work goes to Codex through a
  handoff, unless the owner asks otherwise.

## Working style for Claude Code
- Work one build-plan task at a time; tick its checkbox in `docs/04-build-plan.md` when acceptance criteria pass.
- Write or update tests in the same change as the code.
- For any change touching auth, RBAC, money, or receipts: add negative tests (forbidden role, over-limit amount, replayed idempotency key).
- Prefer editing existing files over creating parallel versions. Don't add dependencies not listed above without asking.
