# HOPE Club ERP — Load Test Report

How the front end (portal), back end (API) and database behave under load, with 200 and 1,000 simultaneous staff users, and what to expect in production.

Test date: 26 November 2026. Build plan item M7.3. Version 3: final figures, after every fix in section 7. Every figure was measured unless it is marked as an estimate.

## 1. Verdict

| Layer | 200 users | 1,000 users | Status |
|---|---|---|---|
| Front end (portal), full page loads | Median 20 ms, 95 % under 43 ms, 0 failures | Median **42 ms**, 95 % under **148 ms**, 0 failures | **Pass** — target 95 % under 500 ms |
| Back end (API) | — (light: 6 % of one core) | 75,322 requests, **0 failures**; 95 % under 3 ms (page data), 6 ms (screen reads), 13 ms (saves) | **Pass** — targets 120 / 120 / 250 ms |
| Database (PostgreSQL 18) | 4 % of one core | **16 %** of one core at about 290 transactions/s; at most 5 queries at once; 99.99 % of reads from memory | **Pass** |
| Live notifications | — | 40 live streams, 0 refused, 0 dropped, every event delivered | **Pass** |
| Memory | Portal 157–232 MB | Portal 195–333 MB, API under 225 MB, database about 165 MB | **Pass** — stable, within the production limits |

**In short:** after the fixes in section 7, a single copy of each part served 1,000 simultaneous, continuously active users on one machine, with no failed request and every target met with a wide margin. Production runs two copies of the portal (section 9). My assessment of real-world behaviour is in section 10.

## 2. What was tested

### 2.1 The simulated staff

Each simulated user is a real staff account (its own sign-in session), behaves like a person and is limited by the same per-account rules as production (300 requests a minute per account stays on).

| | |
|---|---|
| Users | 200 or 1,000 accounts: 1 in 50 an administrator, about 1 in 5 finance staff, the rest read-only staff |
| Arrival | Everyone signs in within 2 minutes (a "morning rush"), then stays active for 3 minutes |
| Behaviour | Open a page, read it for 5–15 seconds (random), open the next one; this repeats for the whole test |
| Pages | Dashboard, donors, donations (all and pending), projects, payments, receipts, donor search |
| Saves | Finance staff: 30 % of their page views also create a donor and a donation with a payment |
| Live bell | Every administrator keeps two tabs open, each holding a live notification stream |
| Data | 5,000 donors, 20,000 donations, 15,000 payments, about 5,000 receipts, 300 projects, 10,000 project allocations, 50,000 notifications, growing during the test |

This is a deliberately heavy model: every user clicking continuously, every 10 seconds on average, at the same time. Real use spreads over the working day (section 8).

### 2.2 Two tests

1. **API test** (`npm run load:api`): the simulated staff call the API directly, exactly as the portal does for each page (session, lookup lists, the screen's data; and the bell for administrators).
2. **Portal test** (`npm run load:portal`): the simulated staff load complete pages from the portal's **production build** (`next build` + `next start`), with the memory limit production uses. Each page load makes the portal sign the visitor in, call the API and render the full HTML on the server — the most expensive thing a visitor can ask for.

Both use [k6](https://k6.io) (in Docker) as the load generator and a throwaway PostgreSQL 18 database seeded for the test; nothing touches the development database.

### 2.3 Test machine

| | |
|---|---|
| CPU | Intel Core Ultra 9 285H, 16 cores |
| Memory | 32 GB (PostgreSQL container limit: 16 GB) |
| Software | Node.js 26, Next.js 16, Express 5, PostgreSQL 18 (Docker), k6 |

One laptop ran everything: the load generator, the portal, the API and the database, so the servers competed with k6 for the CPU. There was no Caddy, TLS, compression or internet in front, and rate limits were kept in memory instead of Valkey. Section 10 says how production differs.

## 3. Results by number of users

| | 200 users | 1,000 users |
|---|---|---|
| **Front end: full pages served** | 4,884 (15.5 per second) | 24,401 (77.5 per second) |
| Median page | 20 ms | 42 ms |
| 90 % / 95 % / 99 % of pages under | 35 / 43 / 67 ms | 117 / 148 / 284 ms |
| Slowest page | 309 ms | 492 ms |
| Failed pages | **0** | **0** |
| Portal CPU / memory | 0.29 core / 157–232 MB | 1.13 cores / 195–333 MB |
| Page size (before compression) | about 103 KB | about 103 KB |
| **Back end: API process** | 0.06 core | 0.19 core, under 225 MB |
| **Database** | 63 transactions/s, 4 % of one core, 1 query at a time | 294 transactions/s, 16 % of one core, at most 5 queries at a time, about 165 MB |

Going from 200 to 1,000 users (five times the traffic) raised the median page time from 20 to 42 ms; nothing came close to a limit.

## 4. Back end (API)

**1,000 users, 5 minutes 14 seconds, 75,322 requests, 0 failed.**

| Request type | Count | Median | 95 % under | 99 % under | Slowest | Target (95 %) |
|---|---|---|---|---|---|---|
| Page data (session + lookup lists, every page) | 49,018 | 1.7 ms | **3.1 ms** | 4.0 ms | 22 ms | 120 ms |
| Screen reads (lists, dashboard, search, bell) | 23,704 | 4.1 ms | **6.4 ms** | 7.6 ms | 25 ms | 120 ms |
| Saves (new donor; donation + payment) | 2,600 | 9.0 ms | **12.8 ms** | 15.4 ms | 32 ms | 250 ms |
| **All** | **75,322** | 2.2 ms | 6.2 ms | 10.6 ms | 32 ms | |

- About 300 requests/s with all 1,000 users active; 1,300 donors and 1,300 donations with payments created, all successfully.
- Every per-account limit stayed on; no user was ever refused.
- **Live notifications:** 40 streams (20 administrators × 2 tabs) held for the whole test, 0 refused, 0 errors; each received all 2,600 events (every saved donor, donation and payment).

## 5. Database (PostgreSQL)

| Measure | 1,000 users (API test) | Before the query fixes |
|---|---|---|
| Transactions | about 280 per second | 291 per second |
| CPU | **16 %** of one core (peak 22 %) | 35–68 % of one core |
| Queries running at the same moment | at most 2 (pool of 10) | at most 5 |
| Reads served from memory | 99.99 % | 99.99 % |
| Rollbacks / deadlocks / temporary files | 0 / 0 / 0 | 0 / 0 / 0 |

### 5.1 Full-table reads found and fixed

The first runs showed most list screens reading and sorting **whole tables** to show one page. Query plans on the test data, before and after:

| Screen | What the database did before | Before | After |
|---|---|---|---|
| Donors list | read all donors, sorted them | 2.6 ms | 0.2 ms |
| Donations list | read all donations, joined every donor, sorted | 19.8 ms | 0.8 ms |
| Payments list | read all payments, donations and donors, sorted | 22.0 ms | 0.8 ms |
| Receipts list | read all receipts, donations and donors, sorted | 14.4 ms | 0.5 ms |
| Projects list | added up the funding of every project from every allocation | 19.7 ms | 2.4 ms |
| Dashboard: outstanding total | read every unpaid donation | 8.2 ms | 2.2 ms |
| Donor search at **200,000 donors** | read every donor | 173 ms | 6 ms |

The "before" costs grew with every record added; the "after" costs stay flat as the data grows, because each list now reads only the rows it shows (sort-order indexes, migrations `0020`–`0026`). The dashboard's outstanding total is live by design, so it still grows with the number of unpaid donations, but it now reads a compact index instead of the donations.

## 6. Front end (portal)

The portal renders each page on the server: it checks the session, loads the lookup lists and the screen's data from the API, and sends finished HTML.

### 6.1 How the portal got here (1,000 users, one portal process)

| Stage | Pages/s | Median page | 95 % under | Failures |
|---|---|---|---|---|
| First run (memory leak, full-table queries, 50-row lists) | 31 | 17.9 s | 22.2 s | 0 |
| Memory leak fixed | 47 | 6.0 s | 12.3 s | 0 |
| Database queries fixed | 76 | 180 ms | 536 ms | 0 |
| **20-row pages (final)** | **77** | **42 ms** | **148 ms** | **0** |

### 6.2 Data grids: 20 rows per page

Every data grid (donors, donations, payments, receipts, projects table, users, audit log, security anomalies) now shows **20 rows per page with Previous / Next**, instead of 50 rows with "Load more". Pages use the same index-friendly cursors, so page 500 costs the same as page 1; there are no page totals, which would need a count of every matching row.

Measured effect: pages are **31 % smaller** (about 103 KB instead of 150 KB), the portal needs less CPU per page (about 15 ms instead of 19 ms), and at 1,000 users the slowest 5 % of pages came down from 536 ms to 148 ms. At 200 users page times were already low and stayed the same. A benefit the test does not measure: returning to a browser tab refreshes one page of 20 rows, where "Load more" refreshed every batch the user had loaded.

### 6.3 Memory leak — found and fixed

The first portal runs showed memory rising without limit (192 MB → 1.3 GB in 5 minutes at 200 users). With a 384 MB limit, as a production container would have, the portal **crashed after 3 minutes**. Cause: the data-fetching library kept each server request's data for 5 minutes after the page was sent. Fixed (`front-end/src/lib/query-client.ts`, guarded by a test); memory now stays flat, as section 3 shows.

## 7. Problems found during testing — all fixed

| # | Problem | Effect | Fix |
|---|---|---|---|
| 1 | Portal memory leak (section 6.3) | Portal crashes every few minutes under load | Fixed; regression test |
| 2 | List screens read and sorted whole tables (section 5.1) | Lists slower with every record; most of the database's load | Sort-order indexes (`0020`–`0024`) |
| 3 | Projects list totalled every project's funding on every page | Cost grew with all allocations | Funding computed per listed project; test added |
| 4 | Donor search by code had no index | 173 ms per search at 200,000 donors | Trigram index (`0025`) |
| 5 | Dashboard outstanding total read every unpaid donation | Dashboard cost grew with unpaid donations | Index-only path (`0026`) |
| 6 | Lists loaded 50 rows per batch and refreshed every batch | Heavier pages and refreshes | 20-row pages with Previous / Next |
| 7 | Portal closed idle connections after 5 s (Node default); Caddy keeps them longer | An occasional **502 error** for a visitor | `KEEP_ALIVE_TIMEOUT=65000` in the portal image |
| 8 | Production compose file put 2 portal replicas on one port | The second replica could never start | One port per replica, Caddy balances both |
| 9 | No memory limit on the portal container | A leak would slow the whole server | 512 MB heap cap, 768 MB container limit |
| 10 | Test tooling problems (test API keep-alive, a process left running, empty money tables in the seed, a memory cap applied to the build) | False failures and incomplete measurements | All corrected before the final runs |

Graceful handling was also seen: in an overloaded run before the fixes, when the portal briefly could not reach the API, 4 pages showed the "service briefly unavailable" screen (which retries by itself) instead of an error page.

## 8. What this means for 700–1,000 staff

The number that matters is **full page loads per second at the busiest moment**. Estimates:

| Busiest moment | Staff actively clicking | One page every | Page loads/s |
|---|---|---|---|
| Normal day | 150–250 | 30 s | 5–8 |
| Busy peak (month end, campaign) | 400–500 | 20 s | 20–25 |
| Everyone at once (this test) | 1,000 | 10 s | about 80–100 |

On this laptop one portal process served 77 pages/s with 95 % under 148 ms. A VPS core is usually slower, and the portal there shares the server with the database, the API and the PDF worker. As a **planning figure** I use **30 page loads/s per portal process** (about 40 % of what was measured). Two portal processes then cover about 60 pages/s: every row of the table above except "everyone at once" with a wide margin, and that last one on KVM 8.

## 9. Recommended production set-up

These are in the VPS deployment guide (document 5, version 2) and `docker-compose.prod.yml`.

| Item | Recommendation | Why |
|---|---|---|
| Server | **KVM 4** (4 vCPU, 16 GB) minimum; **KVM 8** (8 vCPU, 32 GB) if most staff may work in the portal at the same moment | Two portal processes, API, worker (PDFs), PostgreSQL, Valkey and Caddy share the CPUs |
| Portal | **2 processes** behind Caddy | Doubles page capacity; one keeps serving while the other restarts |
| API | 1 process (2 on KVM 8) | About a fifth of one core while serving the 1,000-user portal test |
| Portal memory | 512 MB heap cap, 768 MB container limit | Measured 157–333 MB |
| Keep-alive | Portal and API 65 s | Prevents occasional 502s behind Caddy |
| Office network | `SECURITY_ALLOWLIST` = the office's public address | Staff behind one address must not share the per-address sign-in limit |
| PostgreSQL | Memory settings for the plan; `pg_stat_statements` on | Shows the slowest queries in production |
| Before go-live | Portal load test on the chosen VPS (guide section 12; scripts made Linux-ready by guide task G8) | Confirms the planning figure on the real hardware |

## 10. Verdict: how the system will behave in production

**My overall verdict: the application is ready to serve 700–1,000 staff responsively and reliably on the recommended set-up**, provided the load test on the chosen VPS (section 9) passes before go-live. The evidence is strong for the software itself; the remaining uncertainty is about the production hardware, not the code.

### 10.1 What I expect

- **Day-to-day use will feel fast.** At normal load (5–25 page loads/s) the servers will be far below their limits: the API answers in a few milliseconds and the database works at a small fraction of one core. What staff will feel is mostly their own **internet connection** to the server, typically 50–200 ms per page on top of the server time, and their browser. A page should usually appear in well under half a second.
- **Nothing will fail under load.** No test produced a failed request after the fixes, even at 1,000 users clicking every 10 seconds. The per-user limits are generous for a person (300 requests a minute), and if a limit or a brief outage is ever hit, the portal shows a "busy" screen that recovers by itself and loses nothing.
- **Growth is safe.** Lists, search and the projects screen now cost the same whatever the size of the tables, so performance will not drift down as years of donations accumulate. The only live total that grows with the data is the dashboard's outstanding balance, and it is index-backed.
- **Live notifications will keep working at this scale**, with a fallback to refreshing every 60 seconds if a network blocks the live stream.

### 10.2 What will differ from this test

| Difference | Expected effect |
|---|---|
| **Slower VPS cores**, possibly shared with other customers ("noisy neighbours") | Server times perhaps 1.5–2.5 times those measured here, still well within the targets at normal load. This is why the planning figure is 40 % of the measured capacity, and why the VPS load test matters. |
| **TLS and compression** in Caddy | A little extra CPU per page, but pages shrink from about 103 KB to roughly 15–20 KB on the wire, which helps staff on slow connections far more than it costs. |
| **Real browsers** | Moving between screens still makes the portal render the new screen on the server, but as a compact payload rather than a whole HTML document; turning pages and refreshing a list go through the portal's API proxy, which is much lighter than a page render. Overall, real use costs the server less per click than this test's full page loads. |
| **Rate limits in Valkey** instead of memory | About a millisecond more per request; negligible. |
| **Two portal processes** instead of one | Twice the page capacity, and no outage when one restarts. |

### 10.3 What was not load-tested (and how to watch it)

- **A sign-in rush.** Test sessions were created directly. Each real sign-in deliberately costs CPU (password hashing), so 1,000 people signing in within a few minutes adds a short burst of load. That is acceptable on KVM 4, and worth watching on the first Monday morning.
- **PDF receipts and reports.** These are rendered by headless Chromium in the worker, which is CPU- and memory-heavy. A burst of receipts (for example a bulk issue) competes with the portal for CPU. The worker processes jobs from a queue, so a burst delays the PDFs rather than the pages; on KVM 4, prefer issuing large batches outside peak hours.
- **Large spreadsheet imports and exports.** These are bounded (5 MB uploads, streamed exports) but were not run under load.
- **Network-level attacks.** The protections (rate limits, automatic blocking, the optional web firewall, guide task G7) were tested functionally, not under a flood.

### 10.4 Risks to watch after go-live

1. **CPU on a small VPS at simultaneous peaks.** Watch the server's CPU during the busiest hour of the first weeks; if it stays above about 70 %, move up a plan (a resize, not a rebuild).
2. **The portal's restart count** (guide section 13). A rising count would mean a replica keeps reaching its memory limit, so a new leak to report.
3. **Slow queries** in `pg_stat_statements` (guide section 13), especially after new features add new lists or reports.
4. **A single server.** One VPS is one point of failure: the backups and the monthly restore drill (guide section 11) are what protect the data.

## 11. Next steps

1. **Load test on the chosen VPS** before go-live (guide section 12), after making the scripts Linux-ready (guide task G8).
2. **Watch the first weeks** as in section 10.4.
3. **Optional:** load-test a sign-in rush and a bulk receipt run on the VPS, to measure the two bursts this report could not.

## 12. Reproducing these results

```
npm run load:api                          # API, 1,000 users (2-minute ramp, 3-minute hold)
npm run load:portal                       # portal production build, 1,000 users
$env:LOAD_USERS=200; npm run load:portal  # 200 users
```

Both need Docker (Windows today; Linux after guide task G8) and use ports 8190 (API) and 3190 (portal) with a throwaway database; nothing else may use those ports during a run, and the machine should otherwise be idle for clean figures. k6's full summary is written to `backend/load/.summary.json` and `backend/load/.portal-summary.json`; any failed request is logged with its status code, address and reason.
