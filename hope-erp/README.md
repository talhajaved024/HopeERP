# HOPE Club ERP — specification pack

Drop this folder in as the root of a new repository and open it with Claude Code.

| Path | What it is |
|---|---|
| `CLAUDE.md` | Project memory Claude Code loads automatically: stack, commands, non-negotiable rules |
| `apps/api/CLAUDE.md`, `apps/portal/CLAUDE.md` | Extra rules loaded when working in each app |
| `docs/01-frontend.md` | Portal spec: design tokens, screens, security, performance |
| `docs/02-backend.md` | API spec: auth, RBAC matrix, endpoint catalogue, workers, error contract |
| `docs/03-database.md` | Schema explanation, triggers, indexes, roles, operations |
| `docs/04-build-plan.md` | Ordered task checklist with acceptance criteria |
| `db/bootstrap/roles.sql`, `db/migrations/0001_init.sql` | Executable SQL (tested on PostgreSQL 16; targets 18) |
| `docker-compose.yml`, `.env.example` | Local stack: Postgres 18, Valkey, MinIO, Mailpit |
| `.claude/commands/next-task.md` | `/next-task` slash command: implement the next build-plan task |
| `docs/pdf/` | Designed PDF versions for the client |

## Start
```bash
claude            # in this folder
> /next-task      # begins with M0.1 (monorepo scaffold)
```
