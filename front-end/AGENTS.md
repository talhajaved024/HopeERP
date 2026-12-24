# front-end/AGENTS.md — front-end engineering rules

The rules for all code in `front-end/` (`@hope/portal`). Read the root `AGENTS.md` first: it covers your
role, the handoff process and what you may change. The spec is `hope-erp/docs/01-frontend.md`. Its
"as built" notes win where they differ from the original text.

Most of these rules are already enforced or relied on by existing code. When in doubt, find the
nearest existing feature that does something similar (Donors, Donations, Announcements, Lookups) and
follow its pattern. Don't build a parallel one.

## 1. Stack (pinned: don't swap or add libraries without asking)

Next.js 16 (App Router) + React 19, TypeScript strict (`noUncheckedIndexedAccess`), Tailwind CSS v4,
Radix primitives (`radix-ui`) with our own `components/ui` kit, TanStack Query v5, TanStack Table v8 +
Virtual, React Hook Form + Zod (schemas from `@hope/shared`), Motion, Recharts, cmdk, Sonner, nuqs,
lucide-react, react-day-picker 10.0.3 (lazy calendar), decimal.js, MapLibre (lazy-loaded), next-themes. Tests: Vitest, Testing Library, MSW,
Playwright.

## 2. Layout

```
front-end/src/
├─ app/
│  ├─ (auth)/      login (Staff / Donor flip), mfa, accept-invite, reset-password,
│  │               donor/* (register, verify, setup, forgot-password, reset-password)
│  ├─ (portal)/    staff screens: dashboard, donors (with link-requests), donations (with
│  │               submissions: Donor submissions), payments, projects, vendors,
│  │               allocations, receipts, reports,
│  │               admin/* (users, audit, import, anomalies, lookups, announcements, roles)
│  ├─ (donor)/my/  donor area (own session, no sidebar), with donations/new (record a donation)
│  ├─ give/[token]/  public donation form behind a staff member's link (no session)
│  ├─ view-as/     impersonation views of another user's portal
│  ├─ bff/version/route.ts     public release ID, served locally without an API call
│  └─ bff/[...path]/route.ts   the only path from the browser to the API
├─ features/<feature>/{api.ts, search-params.ts, components/, hooks/}
├─ components/     ui/ (kit), shell/ (sidebar, topbar, bell, session, lookups, shortcuts), data-table, pager, skeletons
├─ lib/            api-client (server only), bff-client, format, rbac, date-range, form-errors, form-resolver, …
├─ styles/globals.css   design tokens
└─ proxy.ts        Next 16 request proxy (formerly middleware.ts): CSP nonce, session redirects, refresh
```

Naming: kebab-case files, PascalCase components, camelCase JSON fields, `import type` for types, no
`any` (use `unknown` and Zod), no `console.log` (ESLint allows `warn` and `error` only).

## 3. Talking to the API

- **Server Components by default.** Add `"use client"` only to interactive leaves.
- **Server code** calls the API through `@/lib/api-client` (`server-only`). **Client code** calls
  `/bff/*` through `@/lib/bff-client` (`bffGet`, `bffPost`, `bffPatch`, `bffDelete`). The browser never
  calls the API host. ESLint blocks server-only imports in `features/**` and `components/**`.
- **Donor pages** use their own pair: `lib/donor-auth.ts` (server) and `lib/donor-client.ts` (browser,
  with the donor CSRF cookie). Donor and staff sessions never mix.
- **The public donation form** calls `/bff/donation-form/*` with the link's token in the body. `bff-client.ts` sends
  those calls without cookies, CSRF token, referrer or session refresh. Its steps (`features/donation-form/gift-steps.tsx`)
  are shared with the donor portal's form.
- **Payment proofs:** use `useProofUpload` and the viewer in `features/payment-proofs/`. A 503 `virus-scan-unavailable`
  belongs at the upload field and keeps the file; a 422 there needs another file.
- Types and Zod schemas come from `@hope/shared`. Never redeclare an API type in the portal.
- API errors are RFC 9457 problems. Use `applyProblemToForm()` to put `errors[].path` on form fields
  and `toastProblem()` for the rest (`lib/form-errors.ts`).
- **Data is always fresh:** TanStack Query uses `staleTime: 0` and refetches on mount, focus and
  reconnect. Don't add longer `staleTime` values or client caches of server data.
- **Query keys** follow the feature's key factory (see `donorKeys` in `features/donors/api.ts`):
  `all → lists() → list(filters) → page(filters, cursor)`. Mutations invalidate on settle. Optimistic
  updates that walk cached lists go through `mapListRows` (`lib/list-cache.ts`).
- Forms that create donations, payments, projects or vendors send an **`Idempotency-Key`**: one UUID per opened
  form (see `new-donation-sheet.tsx`, `record-payment-dialog.tsx`). Never one per click.
- **Possible duplicates:** New donation and Record payment send `warnIfDuplicate: true`. On 409
  `possible-duplicate` the form asks, then sends again with the same key and without the flag
  (`features/use-duplicate-warning.tsx`).
- **Edit conflicts:** edit forms for donors, donations, payments, projects and vendors send
  `expectedRevision`, the revision the form was filled from. On 409 `record-changed` they offer the latest
  details (`features/use-edit-conflict.tsx`).

## 4. Lists and filters

- Data grids show **20 rows per page** with Previous / Next: keyset cursors, `?after=` in the URL,
  `components/pager.tsx` + `lib/use-cursor-pager.ts`, and the first page rendered on the server with
  `prefetchGridPage` (`lib/server/prefetch.ts`). No page numbers, totals or OFFSET.
- Filters live in the URL through **nuqs** (`features/<feature>/search-params.ts`). Changing a filter
  returns the grid to page 1.
- Date filters on money grids default to the **current month** in `DISPLAY_TIME_ZONE`
  (`Asia/Karachi`) through `lib/date-range.ts` (`from=any` / `to=any` = no limit).
- `DataTable` has a `loading` prop: real headers over skeleton rows on first load, page turns and
  filter changes. Background refreshes dim the rows instead.
- Lists over 100 rows that aren't paged (pick-lists, board) are virtualized or loaded in batches.

## 5. Lookups, labels and statuses

- Every list the UI shows (roles, payment methods / Paid Via, project names and types, sources,
  status labels and tones, audit actions…) comes from the database through **`useLookups()`**
  (`components/shell/lookups-context.tsx`). ESLint refuses the constant lists from `@hope/shared`.
  Never hard-code a label list.
- Status badges always show **icon + label**, never colour only: `StatusBadge` / `ToneBadge`
  (`components/ui/status-badge.tsx`).

## 6. Money, dates and numbers

- Amounts are **strings**. Display with `formatMoney(amount, currency)` or `components/ui/money.tsx`.
  Parse and calculate with `parseMoney` / `subtractMoney` / `decimal.js` (`lib/format.ts`). Never
  `parseFloat` or `Number()` a stored amount.
- Totals are **per currency**. Never add PKR and USD together.
- Money and codes use `tabular-nums`. Codes (`DN-…`, `HP-…`, `RCPT-…`) use the mono font
  (`components/ui/code-text.tsx`).
- Dates: `formatDate`, `formatDateTime`, `formatRelativeTime`, `todayIsoDate` (all in the display time
  zone). The API takes `YYYY-MM-DD`.

## 7. Permissions, data scope and views

- The session (`useSession()`, `useCan(permission)`, `useReadOnly()` in
  `components/shell/session-context.tsx`) gives the user's **permission codes**. Show or hide by
  permission (`can()` in `lib/rbac.ts`), **never by role name**. The API is the real check. The UI
  only hides what would be refused.
- **Data scope.** A role sees all records or only its own (`MeResponse.dataScope`). Money screens show
  `OwnRecordsHint`. Donors added by someone else have `mine: false`: contacts show as "Hidden" and
  there is no Edit or Remove.
- **Impersonation views** (`/view-as/<id>/…`): links and navigation must keep the prefix. Use
  `PortalLink` / `usePortalNavigate()` (`components/shell/portal-link.tsx`), never a bare `next/link`
  `href` to a portal route. In a read-only view (`useReadOnly()`), hide every write action. The bell is
  always the signed-in person's own.
- A super admin's name is hidden from everyone else. The API returns `null` for it, and the UI must
  handle that without showing a gap.

## 8. Forms

- React Hook Form with `schemaResolver(schema)` (`lib/form-resolver.ts`), where `schema` comes from
  `@hope/shared`. Mark required fields. Show the API's field errors on the fields.
- Heavy sheets and dialogs load on first open: `lazyOnOpen` (`lib/lazy-on-open.tsx`), registered in
  `features/lazy-forms.ts`.
- Toasts: `import { toast } from "@/components/ui/toaster"`. ESLint refuses importing `sonner`
  directly (CSP-safe styles).

## 9. Design system (HOPE Club brand)

| Use from `components/ui` | When |
|---|---|
| Select | Short fixed lists. Use `""` for empty options. The viewport needs the page nonce. |
| SearchableSelect / Combobox | Long or growing lists, loaded locally / searched on the server. |
| DatePicker | Day-first text with a lazy calendar. Keep the form and request value as YYYY-MM-DD. |
| Checkbox / Switch / RadioGroup | Independent choice / on or off / one of several. Use Controller for form values. |
| Slider / Progress | Adjustable value / upload progress. Save a slider on release. |
| NumberInput / SearchInput | Numeric input without arrows / text search with Clear. Money stays text. |
| Collapsible / TextTooltip | Expandable details / full or explanatory text available on focus and tap. |

- Tokens are in `styles/globals.css`: brand royal blue `#046BD2` / `#045CB4`, navy `#013F8A`, deep navy
  heading `#0A2A5C`, sky `#2FA8DF`. Light and dark themes.
- Components use **semantic variables** (`bg-[var(--surface)]`, `text-[var(--heading)]` or the Tailwind
  theme aliases). **No raw hex** in components.
- Fonts: **Poppins** (`font-display`) for headings, card, dialog and sheet titles, and dashboard figures.
  **Inter** for body, tables and forms.
- **Compact sizing:** fields and buttons `h-9` (small 28 px), table cells `px-3 py-2`, card padding 16
  px, page titles `text-xl`, section gaps `gap-4`, top bar 56 px, sidebar 240 px.
- Touches: `.lift` on clickable tiles, `.brand-gradient`, `.sidebar-surface`, blue hover on rows and
  buttons. Keep motion subtle and respect reduced motion.
- **Loading:** skeletons shaped like the content (`components/ui/skeleton.tsx`,
  `components/page-skeletons.tsx`). Every portal route has its own `loading.tsx`.

## 10. Accessibility (WCAG 2.2 AA; axe must find nothing serious)

- Every interactive element is reachable and usable by keyboard, with a visible focus ring. Targets
  are at least 24×24 px.
- Contrast: **don't put `text-muted` on `bg-muted`** (4.4:1 fails). Use `text-fg/75`.
- A group of placeholders is one `role="status"` with a name. Charts have a text or table alternative.
- When you add a **sidebar link**, check the sidebar footer at 720 px height: it must stay inside the
  navy panel. Shortcuts are `g` + key in `components/shell/nav.ts`; don't reuse a taken key.
- Every new screen goes into the light and dark accessibility scan in `e2e/03-screens.spec.ts`.

## 11. Security

- No tokens, session or personal data in web storage or JS-readable state. Cookies are set only by the
  API.
- No `dangerouslySetInnerHTML` (ESLint error). User text (announcements, notes, captions) is shown as
  text, with line breaks via CSS.
- CSP with a nonce (`lib/csp.ts`, applied in `proxy.ts`). Don't add origins. If a feature seems to
  need one, ask Claude.
- `?next=` and other redirects accept relative paths only (`lib/safe-next.ts`).
- Never log or put into a URL a full email, phone number or token where you can avoid it (open item:
  `/donors?q=`).

## 12. Performance

- Lazy-load heavy modules (MapLibre, charts, PDF preview, large forms) with `next/dynamic` or
  `lazyOnOpen`.
- Budget: initial JS per route should not grow. Check `npm run test:perf -w front-end` when a change
  adds a library or a large client component, and report the per-route numbers.
- The portal runs with a 512 MB heap in production. Never keep per-request state at module level on
  the server.

## 13. Tests

- **Unit / component:** Vitest + Testing Library, `*.test.tsx` next to the component. Use
  `src/test/render.tsx` (providers) and `src/test/lookups.ts` (lookup fixtures). Use MSW for API
  responses. Test behaviour (what the user sees and can do), including the forbidden and read-only
  cases.
- **Browser (e2e):** `front-end/e2e/*.spec.ts`, run against a disposable stack with one seeded user per
  role (`backend/scripts/e2e-api.ts`, Claude's file: ask for new seed data in your report). Use the
  helpers in `e2e/helpers.ts` (`signIn(page, role)` handles the two-step code, `loginField`,
  `expectAccessible`, `bffPost`). Seeded roles: `admin` (super admin), `regular_admin` (Manager
  Operations), `finance`, `project_manager`, `viewer`. Each account may sign in at most 5
  times per 15 minutes. How to run beside the dev server: root `AGENTS.md` §6.
- **Import `test` from `./test`**, not from `@playwright/test`. It keeps every page from being clicked until React has
  taken over the server's HTML. The suite runs the built portal, as on the live site. GitHub's machines are slow: multiply
  every time limit of your own by `PACE` (`e2e/helpers.ts`), and never rely on the order of files uploaded side by side.
- **Wait before you press a key** (the guard above covers clicks only). After a full page load (every link inside a view of another user's portal, `goto`, `reload`),
  buttons and shortcuts are visible before they work. Wait for the page's first request, as `shellReady` does in
  `e2e/04-impersonation.spec.ts`.
- **Time limits.** Unit tests have 20 s, and `findBy…`/`waitFor` 5 s, because the whole suite shares the processor. Don't
  hold on to a row across a list reload; look it up again.
- **Sign-in budget.** Keep a clean run at four attempts or fewer per account, including wrong passwords.
  This leaves room for a worker restart. Reuse a signed-in page within the file where possible.
- **Trace safety and run order.** Keep tracing off in `03-screens.spec.ts` and `staff-invite.spec.ts`
  to protect MFA setup keys and QR codes. Playwright can group files by fixture options, so
  `--list` does not guarantee execution order. Keep the donor phone scan before permanent link
  confirmation in `06-donor-portal.spec.ts`. The receipt scan must handle both first send and resend.
- Commands: `npm run typecheck -w front-end`, `npm run lint -w front-end`, `npm test -w front-end`.
