# HOPE Club ERP — team and way of working

Set up on 2026-12-16 at the owner's request. This file is for everyone on the project: the owner,
Claude Code and Codex.

## Roles

| Who | Role | Responsible for |
|---|---|---|
| **Owner** | Product owner | What gets built and every business rule (money, receipts, permissions, who sees what). Passes handoffs to Codex and reports back to Claude. |
| **Claude Code** | Project manager and team lead · lead senior backend developer · database administrator / developer | Turning the owner's requests into a plan; the API (`backend/`), the database (`hope-erp/db/migrations`, roles, tuning, backups), the shared contract (`packages/shared`), security, the specs and build plan; writing handoffs for Codex; reviewing Codex's work. |
| **Codex** | Lead front-end developer | The staff, donor and vendor portals (`front-end/`): screens, components, UX, accessibility, front-end performance, unit and browser tests. |

Context files: Claude reads `hope-erp/CLAUDE.md` and its memory. Codex reads `AGENTS.md` (root) and
`front-end/AGENTS.md`. Both read `README.md`, `app_context.md` and `hope-erp/docs/`.

## Who changes what

| Area | Owner of the files |
|---|---|
| `backend/`, `hope-erp/db/`, `packages/shared/` | Claude |
| `hope-erp/docs/02-backend.md`, `03-database.md`, `04-build-plan.md`, deployment, runbook, security and test reports | Claude |
| `docker-compose*.yml`, `.github/`, `deploy/` (VPS layout and scripts), root `scripts/`, root `package.json` | Claude |
| `front-end/` (including `e2e/`) | Codex |
| `hope-erp/docs/01-frontend.md` | Codex keeps its "as built" notes; Claude may add API-facing notes |
| `app_context.md` | Both: each appends their own dated entries, never edits the other's |
| `README.md` | Claude; Codex only where a handoff says so |
| `team/` | Claude; Codex fills in the report section of its own handoffs |

`packages/shared` is the **contract** between the two sides: Zod schemas, API types, permission codes
and constants. Only Claude changes it. Codex asks for changes in its handoff report.

## How a feature moves

```
Owner ──request──▶ Claude: plan, owner decisions, API + DB + shared contract, tests
                       │
                       ▼
               team/handoffs/FE-NNN-<slug>.md   (status: Ready)
                       │
Owner ──gives handoff──▶ Codex: builds front-end, tests, fills in "Codex report"
                       │
Owner ──"FE-NNN done"──▶ Claude: reviews against acceptance criteria
                       │
              Accepted ┴ Changes requested → FE-NNNb
```

1. **Request.** The owner describes the feature to Claude.
2. **Plan and decisions.** Claude works out the design and puts open business questions to the owner
   before anything is built. Nothing about money, receipts or permissions is decided by an agent.
3. **Backend first.** Claude builds the migrations, API and shared schemas, with integration tests, so
   Codex builds against a real, tested API. When that isn't practical, the handoff says the API is
   not ready and gives the exact contract, and Codex works against MSW mocks of it.
4. **Handoff.** Claude writes `team/handoffs/FE-NNN-<slug>.md` from `_TEMPLATE.md` and adds it to the
   index (`team/handoffs/README.md`) with status **Ready**. Claude tells the owner it is ready and
   gives a one-line summary to paste to Codex.
5. **Build.** The owner gives Codex the handoff ("Implement `team/handoffs/FE-NNN-<slug>.md`"). Codex
   builds it and, when done, fills in the **Codex report** in the same file, writes its
   `app_context.md` entry and sets the status to **Done, in review**.
6. **Review.** The owner tells Claude it's done. Claude reads the report and the changed code, runs the
   checks, and answers any requests in the report. Then Claude either marks the handoff
   **Accepted** or writes a follow-up `FE-NNNb` (status of the original: **Changes requested**).
7. **Close.** Claude ticks the build plan where relevant and records acceptance in `app_context.md`.

Work that is only backend or only database needs no handoff. Claude does it and logs it as before.
Work that is only front-end still goes through a handoff, so it is planned, reviewed and logged the
same way.

## Handoff statuses

| Status | Meaning |
|---|---|
| Draft | Claude is still writing it or waiting for an owner decision. Not for Codex yet. |
| Ready | Codex can start. The backend it needs is done, or the handoff says what is mocked. |
| In progress | Codex is working on it. |
| Blocked | Codex stopped and wrote why in the report: a question or a request to Claude. |
| Done, in review | Codex finished and filled in the report. Claude is reviewing. |
| Changes requested | Claude found gaps. A follow-up handoff `FE-NNNb` holds them. |
| Accepted | Claude reviewed and accepted it. |

## Shared rules

- **Git (since 2026-12-16):** GitHub `talhajaved024/HopeERP`. A push to `main` that passes GitHub's checks
  is deployed to the VPS automatically. Codex never commits or pushes. Claude commits accepted work;
  **only the owner pushes** (owner's rule, 16 Dec 2026). `app_context.md` stays the readable change log, so every change
  by either agent still gets a dated entry there, fixes included.
- **Ports:** API 8180, portal 3200, test stacks 8190 / 3190. Never 3000, 3100, 3101, 8080, 8081, 8090.
- The owner keeps `npm run dev` running. Neither agent stops it or creates records in the dev
  database.
- `npm run typecheck`, `npm run lint` and `npm test` must pass before anything is reported as done.
- Report honestly: what was verified, how, and what wasn't.
