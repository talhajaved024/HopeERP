# HOPE Club ERP — Test Guide (logic, load, security)

Written on 29 November 2026 for any model or engineer who has to repeat the full test round without the session that first ran it. It says what to run, in what order, what a pass looks like, and what went wrong the first time.

**Counts and timings below are from 29 November 2026 unless a later date is given.** The last full counts are from 21 December 2026: shared 40, API 558, portal 459, browser 46.

Read `app_context.md` (the dated change log) and `hope-erp/CLAUDE.md` first. The last full round is written up in `hope-erp/docs/test-report-2026-11-29.md` (PDF: `HOPE-ERP_7_Test_Report_2026-11-29.pdf`); compare your numbers with it.

## 0. Rules before you start

- **Never test against the development database or the running dev server.** Every command below starts its own throwaway PostgreSQL container and its own servers. Do not create test donors or donations through `localhost:3200` / `:8180`: donors, donations and audit entries cannot be deleted.
- **Do not stop the owner's `npm run dev`.** Everything here runs beside it (ports 8190 and 3190, not 8180 and 3200).
- **Docker Desktop must be running** (`docker info`). Unit and integration tests use Testcontainers; browser and load tests use a container named `hope-e2e-postgres`.
- **One thing at a time on ports 8190 / 3190.** The browser tests, the API load test and the portal load test all use them. Run them one after another, never together. The API integration tests (`npm test -w backend`) use a different container and can run alongside.
- **Do not invent business rules.** If a test shows that money, receipts, permissions or project statuses allow something illogical, show the owner the exact case and ask what should happen. Fix it only after the answer. Plain defects (a 500, a broken layout, a check the form already makes but the API does not) can be fixed directly, and reported.
- **Windows shell quirks.** In the Bash tool, `node -e "..."` breaks on backticks and apostrophes, and a failed command may still have written half its edits. Write a small `.cjs` script to the scratchpad and run it. After any failed edit command, look at the file before running the next one.
- **Log everything** in `app_context.md` with a dated entry: what was run, the numbers, what was fixed, what was left.

## 1. Order of work

1. Baseline: typecheck, lint, all unit and integration tests.
2. Logic tests (section 2).
3. Security tests (section 3).
4. Browser end-to-end tests (section 4).
5. Load tests (section 5).
6. Report and PDF (section 6).

Run step 1 again after every fix.

```bash
npm run typecheck && npm run lint
npm test -w packages/shared
npm test -w backend        # about 3 minutes, needs Docker
npm test -w front-end
```

Reference result on 29 Nov 2026: shared 38, API 372, portal 233, all passing, typecheck and lint silent.

## 2. Logic tests: do the modules agree with each other?

Each module's own limits are tested in its own file. The logic test asks a different question: **can one screen undo what another screen guarantees?** The permanent checks are in `backend/test/integration/logic-rules.test.ts`. Run it alone with:

```bash
cd backend && npx vitest run test/integration/logic-rules.test.ts
```

### 2.1 The rules that must hold

| Area | Rule | Refusal |
|---|---|---|
| Money | Payments never exceed the donation; allocations never exceed the donation | 422 `payment-exceeds-donation`, `allocation-exceeds-donation` (database triggers) |
| Money | A donation's amount cannot drop below what is paid or allocated | 422 on `amount` |
| Money | Currency and donor of a donation cannot be changed | 422 |
| Receipts | No receipt without a payment; one active receipt per donation | 422 `donation-unpaid`, 409 |
| Receipts | A payment cannot be reversed while the donation's receipt is active (void first) | 409 naming the receipt |
| Payments | A Transaction ID is unique among payments that are not reversed | 409; free again after reversal |
| Payments | Date of payment not in the future; Paid Via must be switched on | 422 |
| Payment mode | `full` = first payment equals the donation; `installment` = smaller; a pledge has none | 422 on `paymentMode` |
| Projects | In progress needs an allocation; Funded needs estimate reached; Completed needs estimate and allocation, and a written reason when below the estimate | 422 (`packages/shared/src/project-rules.ts`) |
| Projects | A Funded or Completed project's allocations cannot be lowered below its estimated cost | 422 `project-needs-funds` |
| Projects | Completed and Cancelled projects take no new money | 422 `project-closed` |
| Lookups | A switched-off entry takes nothing new, but stays on old records | 422 |
| Records | No route deletes a donation, payment, allocation or receipt | 404 |

### 2.2 How to find new gaps (the probe method)

When a feature is added, do not start by writing assertions. Start by finding out what the API really does:

1. Copy the header of `logic-rules.test.ts` (clients, helpers) into a temporary file, for example `backend/test/integration/zz-probe.test.ts`.
2. For each "what if" case, perform the steps and **record** the status, the problem type and the resulting figures into an object. Do not assert. Write the object to a JSON file in `afterAll`.
3. Run the file, read the JSON, and sort every case into: correct, plain defect, or needs the owner's decision.
4. Ask the owner about the third group in one go, with the exact case and a recommended answer.
5. Turn every case into a permanent assertion in `logic-rules.test.ts`, then delete the probe file.

Questions that found real gaps on 29 Nov 2026 (ask them again for every new feature):

- After X is done, can I take away what X depended on? (complete a project, then lower its allocation)
- Does a document still tell the truth after the thing it describes changes? (receipt, then reverse the payment)
- Does the API accept what the form prevents? (payment mode against the payment; a future date)
- Is something switched off still accepted by the API? (lookup entries)
- After undoing a mistake, can the correct entry be made? (Transaction ID after a reversal)
- What happens to dependants when a parent is removed? (donor removed with unpaid donations)

Check response shapes before trusting a probe: `POST /v1/donations/:id/payments` returns `{ payment, donation }`, `POST /v1/receipts` returns `{ receiptId, receiptNo, jobId }`. A wrong id in a probe looks like a finding and is not one.

### 2.3 Known behaviours that were left as they are

Report these, do not "fix" them without the owner:

- A donor can be removed while donations are unpaid; the donations stay and can still be paid and receipted.
- A cancelled project keeps its allocations; they can be lowered to 0.01 but never to zero or deleted.
- A completed project can be moved to Cancelled or back to Planned (this is how money is released).
- A donation's date can be in the future. A payment's date can be earlier than the donation's.
- Raising the estimated cost of a Funded project leaves it Funded: status rules are checked when the status changes and when money is taken out, not when the estimate changes.
- Progress can be set to 100 % on a Planned project.
- A receipt shows the amount paid when it was issued; a later payment needs the receipt voided and reissued.

## 3. Security tests

### 3.1 What to run

```bash
cd backend
npx vitest run test/integration/security-sweep.test.ts   # the wide sweep
npx vitest run test/integration/auth.test.ts test/integration/rbac.test.ts test/integration/security.test.ts test/integration/privacy.test.ts test/integration/donor-portal.test.ts test/integration/impersonations.test.ts
cd .. && npm audit && npm audit --omit=dev               # expect 0 for production dependencies (22 Dec 2026: 1 low, development only)
```

### 3.2 What the sweep covers (`security-sweep.test.ts`)

| Attack | Expected |
|---|---|
| Every screen's data without a session | 401, no data in the body |
| Every write without a session | 401 or 403 (the anti-forgery check runs first) |
| Each of the five roles reading each screen | 200 exactly when the role has the route's permission, else 403; never 5xx |
| Viewer writing anything | 403 everywhere |
| Admin creating, promoting to, seeing or changing a super admin | 403/422/404; super admins do not appear in lists |
| Changing your own role or switching yourself off | refused |
| Client-set `status`, `amountPaid`, `recordNo`, `createdBy`, `id`, `receiptNo`, `projectCode` | ignored |
| Token with `alg: none`, signed with another key, signed with a shared secret, edited payload or signature | 401 |
| Session token in `Authorization` header or in the address | 401 (cookies only) |
| SQL, template, path and script payloads in every search box and filter | 200 or 422, never 500; no extra rows; no delay; tables intact |
| Non-ids where ids belong; lookup list names that are table names | 404 or 422 |
| Script in a donor name or purpose | returned as JSON data; escaped in the receipt HTML; receipt preview forbids scripts |
| Formula in a name, then spreadsheet export | cell neutralised |
| 200 KB body, deep nesting, `__proto__`, form-encoded body | refused cleanly, no pollution |
| Write from another origin, with no Origin, or without the anti-forgery header | 403, nothing written |
| Another user's session or background job | 404 |
| Unknown route, bad cursor | no stack trace, query text or software name |
| Wrong password against real and unknown accounts | same answer; cut off with 429 after five |

When adding a route, add its path to `READS` (with the permission from its `authorize(...)`) or to the write list in the sweep. `rbac.test.ts` already fails if a route lacks `authorize()` or `validate()`.

### 3.3 Checks against the running portal (read-only, safe on :3200)

```bash
curl -s -D - -o /dev/null http://localhost:3200/login        # CSP with a nonce, X-Frame-Options DENY, nosniff, Referrer-Policy, Permissions-Policy, Cache-Control no-store
curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" http://localhost:3200/admin/users   # 307 to /login?next=...
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3200/bff/donors                    # 401
curl -s -D - -o /dev/null http://localhost:8180/healthz      # HSTS, CSP default-src 'none', no X-Powered-By
```

Also grep the portal source: no `dangerouslySetInnerHTML`, no `NEXT_PUBLIC_` secrets, `localStorage` holds timestamps only (never tokens).

### 3.4 How to read a failure

Most first-run failures in a new sweep are wrong assumptions in the test, not weaknesses. Before calling something a finding, check:

- Is the path right? (`/v1/auth/forgot-password`, `/v1/donor-portal/auth/forgot-password`; there is no `/v1/donors/:id/donations`.)
- Is the permission name right? The list is `PERMISSIONS` in `packages/shared/src/constants.ts`; donations, payments and the dashboard are read with `donors:read`, receipts with `receipts:issue`.
- Does the parameter exist? An unknown query parameter is dropped, so the list comes back unfiltered. That is not an injection.
- Is the object really private? Notifications are addressed by role, not owned by one user.

A real finding from 29 Nov 2026: `?search=%00` returned 500, because PostgreSQL refuses NUL in text. Fixed for every route in `backend/src/middleware/validate.ts`.

Still open from the static audit (`security-audit-report.md`): L5 (an attacker can lock someone else's account by guessing), I1 (CSP allows inline style attributes). Observed and harmless: the API sends `Access-Control-Allow-Credentials: true` to foreign origins but no `Access-Control-Allow-Origin`, so browsers share nothing.

## 4. Browser end-to-end tests

```bash
cd front-end
cp next-env.d.ts /tmp-or-scratchpad/next-env.bak.d.ts
npx playwright test
cp /tmp-or-scratchpad/next-env.bak.d.ts next-env.d.ts
```

- Since 24 Dec 2026 the suite builds the portal and serves it as on the live site, in its own folder (`.next/e2e`), so it runs beside the owner's `next dev`. Before, a dev server built each page during the test.
- GitHub's machines have 2 processors. Before a release, run the suite on a clean copy with `CI=1` and two processors (PowerShell: `(Get-Process -Id $PID).ProcessorAffinity = 3`).
- Next rewrites `next-env.d.ts` to point at the test folder. Put the original back afterwards.
- Expect 53 tests in 9 files (24 Dec 2026), about 10 minutes. After the last fix, run the whole set once more in one go: on 29 Nov the final fix was only re-run on its own. One file at a time: `npx playwright test e2e/03-screens.spec.ts -g "keyboard"`.
- The files run in order and share one database. In `02-workflow.spec.ts` a failure skips the rest of that file, and `03-screens` then fails for lack of data. **Fix the first failure and rerun before reading the others.**

Traps met so far:

| Symptom | Cause | Fix |
|---|---|---|
| `getByLabel('Email') resolved to 2 elements` | The sign-in card has a Staff and a Donor side; `getByLabel` also matches the inert side | `loginField(page, "Email")` from `e2e/helpers.ts` |
| "Two-step verification" form never appears; page says "Too many sign-in attempts" | More than five sign-ins of one account in 15 minutes | Use another seeded role (`regular_admin`); count `signIn(` per role before adding one |
| Contrast failure on a toast | The scan ran while a success message was fading | Scan before the action, or after the toast is gone |
| Keyboard shortcut does nothing | Keys pressed while the loading skeleton is shown | Wait for the page's heading and `networkidle` first |
| A click or shortcut does nothing right after a full page load, mostly on a cold start | The server-rendered page is visible before it reacts | Wait for the page's first request: `shellReady` in `e2e/04-impersonation.spec.ts` (22 Dec) |
| Contrast failure on sidebar footer on every screen | **Real defect**: a new sidebar link pushed the footer out of the navy panel at 720 px height | Fixed: the links scroll inside the panel. Check this again whenever a sidebar link is added |
| Contrast failure on unselected tabs | **Real defect**: muted text on the muted strip is 4.4:1 | Fixed: `text-fg/75`. Do not put `text-muted` on `bg-muted` |

## 5. Load tests

Tools: k6 in Docker (`grafana/k6`), scripts in `scripts/` and `backend/load/`. Both tests seed their own data: 5,000 donors, 20,000 donations, 15,000 payments, 300 projects, and one account per simulated user.

```powershell
# API: 1,000 users, 2-minute ramp, 3-minute hold. About 8 minutes in all.
$env:LOAD_USERS = "1000"; npm run load:api

# Portal (production build): about 12 minutes with the build.
$env:LOAD_USERS = "1000"; npm run load:portal
# Reuse the build on a second run:
$env:LOAD_SKIP_BUILD = "1"; $env:LOAD_USERS = "200"; npm run load:portal
```

- Results: k6 prints a summary; the same figures are in `backend/load/.summary.json` (API), `backend/load/.portal-summary.json` (portal) and `backend/load/.streams-result.json` (live notification streams). Failed requests are logged as lines starting `FAILED`.
- Run them in the background and wait for the result; do not start the second while the first runs.
- If a run is interrupted, clean up: nothing may listen on 8190 or 3190, and `docker rm -f hope-e2e-postgres`.

Pass marks (k6 thresholds in `backend/load/api.k6.js` and `portal.k6.js`):

| Measure | Target |
|---|---|
| Failed requests | 0 |
| API page data and screen reads, 95 % | under 120 ms |
| API saves, 95 % | under 250 ms |
| Portal full page, 95 % | under 500 ms |
| Live streams | none refused, none dropped |

Reference figures at 1,000 users: API on 29 Nov 75,185 requests, 0 failures, 95 % under 7.7 ms (page data), 12.7 ms (reads), 26.9 ms (saves). Portal on 26 Nov median 42 ms, 95 % under 148 ms; on 29 Nov median 139 ms, 95 % under 378 ms, with the development server running on the same machine. That slowdown was not explained: **stop `npm run dev` (with the owner's agreement) for the portal load test, or say in the report that it was running.** Compare with `hope-erp/docs/load-test-report.md` (26 Nov) and the 29 Nov report. A change of a few milliseconds between runs on a laptop is noise; a doubling is not. If the load script's own requests start failing with 422, a business rule changed and `backend/load/api.k6.js` needs the same change (it creates a donor and a donation with a part payment).

## 6. Report and PDF

1. Write the report as Markdown in `hope-erp/docs/test-report-YYYY-MM-DD.md`. Sections: verdict, what was tested, logic findings (case, decision, fix, test), load figures against targets and against the previous run, security results by attack, defects fixed, what was not tested, open items.
2. Register it in `DOCUMENTS` in `scripts/build-docs-pdf.mjs`, then `npm run docs:pdf`. The PDF lands in the repository root. The converter handles headings, paragraphs, lists, tables, code blocks, block quotes, bold, inline code and links only.
3. Open the PDF (or render pages to images) and look at it: tables must not be cut off.
4. State plainly what was **not** tested. On 29 Nov 2026 that was: production infrastructure (web server, TLS, Valkey, real email; the system has been live since 16 Dec 2026, but these load and attack tests have not been repeated there), the Google sign-in round trip against Google, real object storage under load, and penetration testing by a third party.

## 7. Where things are

| What | Where |
|---|---|
| Change log | `app_context.md` |
| Cross-module rules | `backend/test/integration/logic-rules.test.ts`, `packages/shared/src/project-rules.ts` |
| Security sweep | `backend/test/integration/security-sweep.test.ts` |
| Test helpers (clients, sign-in, `fundProject`, `completedProject`) | `backend/test/helpers.ts` |
| Browser tests and helpers | `front-end/e2e/` |
| Load scripts | `scripts/load-test.ps1`, `scripts/load-test-portal.ps1`, `backend/load/*.k6.js` |
| Static security audit | `security-audit-report.md` |
| Reports | `hope-erp/docs/test-report-2026-11-29.md`, `hope-erp/docs/load-test-report.md` |
