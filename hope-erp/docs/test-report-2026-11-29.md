# HOPE Club ERP — Test Report

Logic, load and security testing of the staff portal, the donor portal, the API and the database.

Test date: **29 November 2026**. Requested by the owner at the end of the day's development. Every figure in this report was measured on that date unless it says otherwise.

## 1. Verdict

| Area | Result | Status |
|---|---|---|
| Business logic | 4 gaps between modules found, decided by the owner and closed; 2 smaller gaps closed; 20 new permanent checks | **Pass after fixes** |
| Automated tests | 643 unit and integration tests and 26 browser tests pass; typecheck and lint clean | **Pass** |
| Load, API | 1,000 users: 75,185 requests, **0 failures**; 95 % of saves under 27 ms | **Pass** |
| Load, portal | 1,000 users: 24,186 full pages, **0 failures**; 95 % of pages under 378 ms (target 500 ms), slower than on 26 November | **Pass**, with a note (section 5.3) |
| Security | 24 new attack checks: no way in without a session, across roles, with forged tokens or hostile input. 1 defect found and fixed (a server error on a NUL character). 0 known vulnerable dependencies | **Pass** |
| Accessibility (found by the browser tests) | 2 contrast defects found and fixed | **Pass after fixes** |

**In short:** the system did what it should under 1,000 simultaneous users and under attack. The weaknesses were in the logic between screens: one screen could undo what another guaranteed. Those are closed, each with a test that fails if the gap reopens.

Not everything could be tested on a development laptop. Section 8 lists what was left out; the main items are the production infrastructure and real email.

## 2. What was tested, and how

| Test | Method | Where it ran |
|---|---|---|
| Logic | A probe exercised about 45 cross-module situations through the real API and recorded what happened. The owner decided the open cases. Every case then became a permanent test. | Throwaway PostgreSQL 18 container |
| Unit and integration | The project's own suites (Vitest, Supertest): API, portal, shared rules | Throwaway PostgreSQL 18 container |
| Browser end-to-end | Playwright drives the real screens in Chromium as each role, with an accessibility scan (axe, WCAG 2.2 A/AA) on every screen in light and dark | Its own API and portal on separate ports |
| Load | k6 simulates staff: sign in, open pages, read 5–15 seconds, repeat; finance staff also save donors and donations | Its own API, portal (production build) and database |
| Security | Attack requests against the running API: no session, wrong role, forged tokens, injection, cross-site requests. Plus header checks on the portal and a dependency audit | Throwaway database; read-only checks on the development portal |

Nothing was written to the development database, and the development server was not stopped. Test machine: Intel Core Ultra 9 285H (16 cores), 32 GB, Windows 11; Node.js, PostgreSQL 18 in Docker.

## 3. Logic test

The question: **can one screen undo what another screen guarantees?** Earlier in the day a project could be completed with no money allocated; that was fixed. This test looked for more of the same.

### 3.1 Gaps found, decided by the owner, and closed

| # | What was possible | Owner's decision | Now |
|---|---|---|---|
| 1 | A payment could be reversed while its receipt stayed active. Example: donation of 1,000, payment of 400, receipt issued, payment reversed. The donation showed 0 paid; the receipt for 400 stayed valid and downloadable. | Block until the receipt is voided | Refused (409) with the receipt number and "Void the receipt first". After the void, the reversal works. |
| 2 | A Completed or Funded project could lose its money afterwards. Example: project completed with 1,000 allocated; the allocation was lowered to 0.01; the project stayed Completed and no reason was asked. | Block the reduction | A Funded or Completed project's allocations cannot go below its estimated cost (422). A project completed below its estimate, with a reason, cannot lose any more. To take money out, the project is moved back first. |
| 3 | The API stored a Payment mode that contradicted the payment: "Full payment" with part or nothing paid, "Installment" with everything paid. The form prevented it; the API did not. | Enforce it | Full payment needs a first payment equal to the donation; Installment needs a smaller one; a pledge has no payment mode. A donation can be marked Full payment later only once it is paid. |
| 4 | A Transaction ID stayed blocked after its payment was reversed. A payment recorded on the wrong donation and reversed could not be recorded on the right one. | Free it on reversal | A Transaction ID is unique among payments that are not reversed (new database index, migrations 0035 and 0036). |

### 3.2 Smaller gaps closed without a question

These contradicted rules the screens already applied.

| What was possible | Now |
|---|---|
| A payment dated in the future (the form refuses it; the API accepted it) | Refused by the API as well |
| A payment through a Paid Via entry that had been switched off in Admin → Lookups | Refused; the entry stays on the payments that already use it |

### 3.3 Rules confirmed as already correct

| Rule | Result |
|---|---|
| Payments never exceed the donation; allocations never exceed the donation (also when two arrive at the same moment) | Holds |
| A donation's amount cannot drop below what is paid or allocated | Holds |
| The currency and the donor of a donation cannot be changed | Holds |
| No receipt without a payment; one active receipt per donation; no receipt once all payments are reversed | Holds |
| In progress needs an allocation; Funded needs the estimate reached; Completed needs an estimate and an allocation, and a written reason below the estimate | Holds |
| Completed and Cancelled projects take no new money, from the Allocations screen or the donation form | Holds |
| A switched-off Source takes no new donations | Holds |
| No route deletes a donation, payment, allocation or receipt | Holds |
| A removed donor's donations stay, and can still be paid | Holds |
| Negative estimates and progress outside 0–100 are refused | Holds |

### 3.4 Behaviours left as they are (for the owner to know)

None of these loses or invents money. They are choices, listed so they are not surprises.

- **Cancelled projects keep their allocations.** An allocation can be lowered to 0.01 but never to zero and never deleted, so a paisa stays on a cancelled project.
- **A completed project can be moved to Cancelled or back to Planned.** This is now the way to release its money; the move is in the audit log.
- **Raising the estimated cost of a Funded project leaves it Funded.** The rules are checked when the status changes and when money is taken out, not when the estimate changes.
- **A donor can be removed while donations are unpaid.** The donations stay and can still be paid and receipted.
- **A donation can be dated in the future; a payment can be dated before its donation.** The second happens in the club's own sheet.
- **A receipt states the amount paid when it was issued.** After a further payment the receipt must be voided and reissued to show the new total.
- **Progress can be set to 100 % on a Planned project.**

### 3.5 Tests added

`backend/test/integration/logic-rules.test.ts`: 20 tests in 8 groups. Two older tests that described the old behaviour were updated.

## 4. Automated test results

| Suite | Tests | Result |
|---|---|---|
| API (unit and integration, real PostgreSQL) | 372 | All pass |
| Portal (components and logic) | 233 | All pass |
| Shared rules | 38 | All pass |
| Browser end-to-end (6 files) | 26 | All pass (see note) |
| Typecheck, lint (all workspaces) | — | Clean |

The API suite grew from 328 to 372 tests during this testing (20 logic, 24 security).

**Note on the browser tests.** They had not been run since 26 November, and the day's work had changed the screens. The first run failed widely for one reason (below, first row). It took four runs to get to green. In the last full run 25 of 26 passed; the remaining one was a timing fault in the test itself and passes after its fix. What the runs found:

| Finding | Kind | Action |
|---|---|---|
| The sign-in card now has a Staff and a Donor side; the tests found two "Email" fields | Test | Tests now pick the side facing the user. The hidden side was already inert for users. |
| **Sidebar footer unreadable.** The new Lookups link made the sidebar taller than a 720-pixel window; the footer text slid out of the navy panel onto the light page. On 14 screens. | **Defect** | Fixed: the links scroll inside the panel; the footer stays in it. |
| **Unselected tabs too faint** on the sign-in card and in Admin → Lookups: contrast 4.4:1, the minimum is 4.5:1 | **Defect** | Fixed: darker text. |
| Sixth sign-in of the same account within 15 minutes was refused | Test | The sign-in limit worked as designed; the new test uses another account. |
| Keys pressed while the new loading skeleton was shown did nothing | Test | The test waits for the loaded screen. |

## 5. Load test

### 5.1 The simulated staff

| | |
|---|---|
| Users | 1,000 accounts: 1 in 50 an administrator, about 1 in 5 finance staff, the rest read-only |
| Arrival | Everyone signs in within 2 minutes, then stays active for 3 minutes |
| Behaviour | Open a page, read it for 5–15 seconds, open the next; for the whole test |
| Saves | Finance staff: 30 % of their page views also create a donor and a donation with a part payment |
| Live bell | Every administrator holds two live notification streams (40 in all) |
| Data | 5,000 donors, 20,000 donations, 15,000 payments, 300 projects, 10,000 allocations, growing during the test |

This is deliberately heavy: every user clicking every 10 seconds on average, all at once.

### 5.2 API, 1,000 users

| Measure | Result | Target | 26 Nov |
|---|---|---|---|
| Requests | 75,185 (239 per second) | — | 75,322 |
| Failed requests | **0** | 0 | 0 |
| Page data, 95 % under | 7.7 ms | 120 ms | 3 ms |
| Screen reads, 95 % under | 12.7 ms | 120 ms | 6 ms |
| Saves, 95 % under | 26.9 ms | 250 ms | 13 ms |
| Slowest single request | 105 ms | — | — |
| Live streams | 40 opened, 0 refused, 0 errors; every stream received all 2,608 events | none lost | same |

Every target is met with a wide margin. Times are about double those of 26 November and still 9 to 15 times inside the targets. Two things differ from that run: the donation lists now carry the tracking sheet's columns (project, paid via, receipt, representative), and this time the development server was running on the same laptop. The test cannot say how much each contributes.

### 5.3 Portal (production build), 1,000 users

Full pages loaded from the portal's production build, with the memory limit production uses (512 MB).

| Measure | Result | Target | 26 Nov |
|---|---|---|---|
| Full pages served | 24,186 (77 per second) | — | 24,401 |
| Failed pages | **0** | 0 | 0 |
| Median page | 139 ms | — | 42 ms |
| 90 % / 95 % / 99 % of pages under | 315 / 378 / 534 ms | 95 % under 500 ms | 117 / 148 / 284 ms |
| Slowest page | 760 ms | — | — |

**The target is met, but pages took about two and a half to three times as long as on 26 November, and 1 page in 100 took longer than half a second.** No page failed. The cause was not isolated; the candidates are:

- the development server and its database were running on the same laptop this time, competing for the processor with the load generator, the test portal, the test API and the test database;
- the donation list now carries more columns per row (project, paid via, receipt, representative), each worked out per donation;
- every route now streams a loading skeleton first, which adds a little work per page.

The API itself answered in 8 to 27 ms under the same number of users (section 5.2), so the time is spent in the portal's rendering or in waiting for the processor, not in the database. The portal's memory and processor use were not recorded in this run.

**Recommendation:** repeat this one test with the development server stopped. If the median returns to about 40 ms, the laptop was the cause. If not, profile the donations page first. Production runs two copies of the portal, which halves the load on each.

## 6. Security test

### 6.1 Attacks tried and results

All 24 checks are in `backend/test/integration/security-sweep.test.ts` and run with the normal test suite.

| Attack | Result |
|---|---|
| Read every screen's data with no session (28 addresses, staff and donor) | Refused (401); no data in any answer |
| Write with no session (18 addresses) | Refused before anything is read or written |
| Each of the 5 roles reading each of 14 screens | Served exactly when the role has the permission, refused (403) otherwise; no server error |
| Read-only role writing (12 kinds of write) | All refused |
| Finance managing users; project manager touching money | Refused |
| Administrator creating, promoting to, viewing or changing a super admin | Refused; super admins do not appear in the administrator's list |
| Changing your own role, or switching yourself off | Refused |
| Sending fields a client must not set: status, amount paid, Record No, author, receipt number, project code | Ignored; the server's own values are stored |
| Forged session tokens: unsigned, signed with another key (3 algorithms), signed with a shared secret, edited role, edited signature | All refused |
| Real token sent in a header or in the address instead of the cookie | Refused |
| SQL injection, template injection, path traversal, script and 5,000-character payloads in 13 search boxes and filters (130 requests) | Treated as text: no error, no extra rows, no delay, no table lost |
| Non-ids where ids belong; table names where a lookup list is expected | Refused |
| Script in a donor's name, city and donation purpose | Stored and returned as data; escaped in the receipt; the receipt preview forbids scripts |
| Spreadsheet formula in a donor's name, then export | Neutralised |
| 200 KB body, 2,000-level nesting, prototype pollution, wrong content type | Refused cleanly |
| Write from another website with the victim's cookies: foreign origin, no origin, no anti-forgery header | All refused; nothing written |
| Another user's session and background job | Not found (404) |
| Error pages and bad input | No stack trace, query text or software name |
| Wrong password on a real and on an unknown account, staff and donor | Same answer; "forgot password" always answers the same |
| Guessing passwords | Cut off after five attempts |

Checked on the running portal: every protected page redirects to sign-in without a session; the portal's data proxy answers 401; pages are sent with a content security policy using a per-request nonce, frame blocking, no content-type sniffing, a referrer policy, a permissions policy and no caching. The API sends strict transport security and identifies no software. The portal stores no token in the browser's storage and uses no raw HTML insertion.

Dependencies: `npm audit` reports **0 vulnerabilities** in 1,208 packages, production and development.

The existing security tests (sign-in, two-step codes, session rotation, attack detection and blocking, encrypted donor contacts, donor portal isolation, impersonation) also pass; they are part of the 372.

### 6.2 Defect found and fixed

| Defect | Risk | Fix |
|---|---|---|
| A NUL character in a search box (`?search=%00`) caused a server error (500). PostgreSQL refuses that character and the refusal was not handled. | Low. Nothing leaked and nothing was changed, but anyone signed in could trigger errors and noise in the logs. | Refused as invalid input (422) on every route, in the shared validation step. |

### 6.3 Open items

| Item | Risk | Note |
|---|---|---|
| L5, from the audit of 26 November: someone who knows a staff email can lock that account by guessing passwords | Low | Deliberate trade-off; the lock is temporary |
| I1, from the same audit: the content security policy allows inline style attributes | Informational | Needed by the animation library |
| The API sends "allow credentials" to foreign origins | None | Without "allow origin", which is not sent, browsers share nothing. Cosmetic. |
| Donors' two-step verification | — | Not built; offered to the owner earlier, undecided |

## 7. Changes made during testing

| Change | Files |
|---|---|
| Payment reversal blocked by an active receipt; future payment dates and switched-off Paid Via refused | `backend/src/modules/payments/service.ts`, `receipts/repository.ts` |
| Payment mode must agree with the payment | `backend/src/modules/donations/service.ts` |
| Funded and Completed projects keep their allocations | `backend/src/modules/allocations/service.ts` |
| Transaction ID unique among active payments | Migrations `0035`, `0036`; `backend/src/lib/problem.ts`, `imports/service.ts` |
| NUL characters refused on every route | `backend/src/middleware/validate.ts` |
| Sidebar scrolls inside its panel; tab contrast | `front-end/src/components/shell/sidebar.tsx`, `login-switcher.tsx`, `lookups-view.tsx` |
| New tests | `logic-rules.test.ts` (20), `security-sweep.test.ts` (24) |
| Browser tests brought up to date | `front-end/e2e/helpers.ts`, `01-auth`, `02-workflow`, `03-screens` |

The two migrations are applied to the development database. They must be applied to any other environment with `npm run db:migrate`.

## 8. What was not tested

- **Production infrastructure.** No Caddy, TLS, compression, Valkey or PgBouncer was in front. Rate limits were kept in memory. Re-run the load tests on the server before go-live.
- **Real email.** Mail went to a local test inbox. Delivery to real inboxes is planned before deployment.
- **Google sign-in against Google.** The tests use a stand-in for Google. The owner signed in with a real Google account by hand earlier in the day.
- **File storage under load.** Photo, video and receipt storage were tested for correctness, not for volume.
- **The new donation form's fields one by one.** The browser test covers the Installment path end to end; the other fields are covered by API tests, not by clicking.
- **An outside penetration test.** These tests were written by the same hand that wrote the code. An independent test is worth having before public launch.
- **The tracking sheet's 206 rows** are not imported, so no test ran on that data.

## 9. Recommendations

1. Repeat the portal load test with the development server stopped (section 5.3), and before go-live re-run both load tests on the production server (`npm run load:api`, `npm run load:portal`).
2. Decide the open items in section 6.3, and whether donors should have two-step verification.
3. Tell finance staff about the two changes they will meet: a receipt must be voided before its payment can be reversed, and money cannot be taken out of a Funded or Completed project without moving the project back first.
4. Whenever a link is added to the sidebar or a tab strip is added, run the browser tests: both accessibility defects came from such changes.
5. Keep `opus_test_guide.md` (repository root) with the project: it explains how to repeat this whole round.
