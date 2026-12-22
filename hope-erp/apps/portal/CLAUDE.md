# apps/portal — rules for Claude Code

> As built, the portal is `front-end/` in the repository root, and Codex builds it. The current rules are in
> `front-end/AGENTS.md`, which wins where the two differ.

Spec: `../../docs/01-frontend.md`. Root rules in `../../CLAUDE.md` also apply.

- Next.js 16 App Router. The request proxy file is `src/proxy.ts` (Next 16 renamed `middleware.ts` → `proxy.ts`).
- Server Components by default; add `"use client"` only to interactive leaves.
- Server code calls the API through `lib/api-client.ts` (`import "server-only"`). Client code calls `/bff/*` through `lib/bff-client.ts`. Never call the API host from the browser.
- Never read, store or pass auth tokens in client code. No localStorage/sessionStorage for anything sensitive.
- Use semantic CSS variables (`bg-[var(--surface)]` or Tailwind theme aliases) — no raw hex in components.
- Forms: React Hook Form + `schemaResolver(schema)` (`lib/form-resolver.ts`) where `schema` comes from `@hope/shared`.
- Money values are strings; display with `formatMoney(amount, currency)` from `lib/format.ts`.
- Lists: server pagination + URL state via `nuqs`; virtualize when > 100 rows.
- Every status badge shows icon + label, not colour only. Every interactive element is keyboard reachable.
- Lazy-load heavy modules (MapLibre, charts, PDF preview) with `next/dynamic`.
- Add or extend a Playwright E2E test for every new user flow. (Storybook was planned but not built.)
