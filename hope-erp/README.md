# HOPE Club ERP — specification pack

> **As built (updated 2026-12-22).** This pack was the starting point. The system has been built and is live at
> `https://hope.brandmatrix.net`. The code is in the repository root (`backend/`, `front-end/`, `packages/shared/`);
> start with the root `README.md`. Still in use from this folder: `docs/` (specs with "as built" notes, runbook,
> deployment guide) and `db/` (every migration). The local stack is the root `docker-compose.yml`, not the one here.

| Path | What it is |
|---|---|
| `CLAUDE.md` | Project memory Claude Code loads automatically: stack, commands, non-negotiable rules |
| `apps/api/CLAUDE.md`, `apps/portal/CLAUDE.md` | Extra rules loaded when working in each app |
| `docs/01-frontend.md` | Portal spec: design tokens, screens, security, performance |
| `docs/02-backend.md` | API spec: auth, RBAC matrix, endpoint catalogue, workers, error contract |
| `docs/03-database.md` | Schema explanation, triggers, indexes, roles, operations |
| `docs/04-build-plan.md` | Ordered task checklist with acceptance criteria, and what was built outside it |
| `docs/deployment-hostinger.md` | How production is installed, operated and rebuilt |
| `docs/runbook.md` | Operating the system, and the administrator guide |
| `docs/project-serials.md` | Rules for project serials such as `FH01178-026` |
| `docs/client-overview.md` | Overview for the club |
| `docs/deployment-vps.md` | Superseded server plan, kept for background |
| `docs/load-test-report.md`, `docs/test-report-2026-11-29.md` | Dated test reports |
| `db/bootstrap/roles.sql`, `db/migrations/` | Executable SQL: the roles, then every migration in order (production runs PostgreSQL 18) |
| `docker-compose.yml`, `.env.example` | The original local stack; not used |
| `.claude/commands/next-task.md` | `/next-task` slash command: implement the next build-plan task |
| `docs/pdf/` | Designed PDF versions of the original specs, for the client |
