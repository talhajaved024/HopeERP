# HOPE Club ERP — runbook and admin guide

For whoever operates the system (sections 1–8) and for HOPE Club's administrators (section 9).
Commands are shown for the reference deployment in `docker-compose.prod.yml`; on another
platform the steps are the same, the tooling differs.

## 1. What runs where

| Piece | Image | Role |
|---|---|---|
| Portal | `portal` | Next.js staff portal. The only thing browsers talk to. |
| API | `api` | Express API. The only component that talks to the database, Valkey and storage. |
| Worker | `worker` | Background jobs: receipt and report PDFs, email, photo processing, imports, dashboard refresh. |
| Migrate | `migrate` | One-shot job that applies `db/migrations` as the schema owner. |
| Valkey | `valkey/valkey` | Rate limits and the job queue. |
| PostgreSQL | managed / dedicated | The data. Reached through PgBouncer (transaction mode). |
| Object storage | S3-compatible | Private bucket: receipt PDFs, report PDFs, project photos. |

All containers run as a non-root user. Only the portal is published, behind the TLS proxy.

## 2. Configuration

Everything is environment variables; secrets come from the platform's secret manager, never
from a file in the repository. The API refuses to start with invalid configuration and prints
every problem at once.

| Variable | Used by | Notes |
|---|---|---|
| `DATABASE_URL` | api, worker | Role `hope_app`, through PgBouncer. |
| `MIGRATION_DATABASE_URL` | migrate | Role `hope_migrator`, **direct** (not through PgBouncer). |
| `VALKEY_URL` | api, worker | Required in production. |
| `PORTAL_ORIGIN` | all | Public https origin of the portal. Also the API's CORS allow-list. |
| `COOKIE_SECRET`, `PASSWORD_PEPPER` | api, worker | 32+ random bytes each. |
| `FIELD_ENCRYPTION_KEY` | api, worker | 32 bytes, base64. Encrypts authenticator secrets and beneficiary contacts. |
| `JWT_PRIVATE_KEY`, `JWT_PUBLIC_KEY` | api, worker | Ed25519 PEM (newlines as `\n`). |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_REGION`, `S3_SSE` | api, worker | Private bucket. |
| `SMTP_URL`, `MAIL_FROM` | worker (api without Valkey) | SES / Resend / SMTP relay. |
| `ORG_NAME`, `ORG_ADDRESS`, `ORG_CONTACT`, `ORG_LOGO_FILE` | api, worker | Printed on receipts and reports. The logo path must be absolute in a container. |
| `STORAGE_PUBLIC_HOST` | portal | Origin of object storage as the browser sees it (photos are shown from, and uploaded to, it). |
| `MAP_TILE_URL` | portal | Optional. Defaults to OpenStreetMap's public tile server. |

**Changing `PASSWORD_PEPPER` invalidates every password. Changing `FIELD_ENCRYPTION_KEY` makes
authenticator secrets and beneficiary contacts unreadable.** Neither is rotated casually — see §5.

The storage bucket needs a CORS rule allowing `PUT` and `GET` with the `content-type` header
from `PORTAL_ORIGIN`, or photo uploads fail in the browser.

## 3. Deploying a release

> **Production since 16 Dec 2026:** releases are automatic. A push to `main` that passes GitHub's checks reaches
> `https://hope.brandmatrix.net` within minutes, through `deploy/hostinger/update.sh` (snapshot, migrations, two
> lanes replaced one at a time). Commands, troubleshooting and rebuilding are in `deployment-hostinger.md`. The rest
> of §3–§4 describes the earlier `docker-compose.prod.yml` plan and is kept for background. On the VPS, roll back by
> pushing a revert of the bad commit.

```bash
export TAG=<git sha>            # the images that passed staging
# 1. Migrations first, as their own reviewed step. Safe to re-run: applied files are skipped.
docker compose -f docker-compose.prod.yml --env-file .env.production run --rm migrate
# 2. Roll out.
docker compose -f docker-compose.prod.yml --env-file .env.production up -d
# 3. Check.
curl -fsS https://<portal>/login > /dev/null && echo portal ok
docker compose -f docker-compose.prod.yml ps        # api and portal must be "healthy"
docker compose -f docker-compose.prod.yml logs --since 5m api worker | grep -E '"level":(50|60)'
```

Migrations are written to be backward compatible with the previous release (expand → migrate →
contract), so step 1 can run while the old version is still serving.

First deployment only: create the roles and the database (`db/bootstrap/roles.sql` creates the
login roles without any password; set real ones from the secret manager right after it, as in
`docs/deployment-vps.md` §7), then create the first administrator with
`npm run db:seed` (reads `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`). That administrator enrols an
authenticator at first sign-in.

## 4. Rolling back

```bash
export TAG=<previous sha>
docker compose -f docker-compose.prod.yml --env-file .env.production up -d
```

Application rollback never needs a schema rollback, because migrations are additive. If a
migration itself is wrong, fix forward with a new numbered migration; do not edit an applied
file. If data was damaged, restore to a point in time (§6) — and say so in the audit record.

## 5. Rotating keys and secrets (every 90 days, or at once after a suspected leak)

| Secret | How | Effect on users |
|---|---|---|
| Database passwords | Change the role password, update the secret, restart api/worker. | None. |
| `JWT_*` key pair | Generate a new Ed25519 pair (`npm run keys:generate`), update, restart. | Everyone is signed out within 15 minutes and signs in again. |
| `COOKIE_SECRET` | Update, restart. | Open forms lose their CSRF token and list cursors; a page refresh fixes both. |
| S3 keys, SMTP credentials | Issue new, update, restart, revoke old. | None. |
| `PASSWORD_PEPPER` | Only after a confirmed compromise. | **Every password must be reset.** |
| `FIELD_ENCRYPTION_KEY` | Only with a re-encryption migration written for the purpose. | Without it: authenticators and beneficiary contacts are lost. |

After a suspected account compromise: Users → the user → *Sign out everywhere*, then *Reset
password* and, if the phone may be involved, *Reset authenticator*.

## 6. Backups and restore

> **Production:** `hope-erp-backup.timer` takes a verified `pg_dump` every night at 02:30 (14 kept), and
> `update.sh` takes one before every deployment (10 kept), all in `/opt/hope-erp/backups`. They aren't copied off
> the server yet. Restore: `deployment-hostinger.md`, Operations and "Rebuild on a new server".

**Policy** (docs/03-database.md §8): continuous WAL archiving with pgBackRest, or the managed
service's point-in-time recovery, to encrypted storage in another region. Full weekly,
differential daily, 35 days retained, monthly backups kept one year. Targets: lose at most
5 minutes of data (RPO), be back within one hour (RTO).

Object storage (receipt and report PDFs, photos) is backed up by bucket versioning plus
cross-region replication. The files matter: the application has no "regenerate this PDF" action
yet, so a lost receipt file can only be replaced by voiding the receipt and issuing a new one.

**Restore drill — monthly, and after any change to the backup setup.** A backup that has not
been restored is not a backup.

1. Restore last night's backup (or a point in time) to a scratch instance.
2. Run the checks below against it. `db/restore-test.ps1` does exactly this for a logical dump
   and is the reference implementation: it restores into a throwaway server, compares row
   counts table by table and runs the money check.
3. Record the date, the restore duration and the result.

```sql
-- Must return 0 rows: stored paid amounts agree with the payments.
SELECT d.id FROM app.donations d
LEFT JOIN app.payments p ON p.donation_id = d.id AND NOT p.is_reversed
GROUP BY d.id HAVING d.amount_paid <> COALESCE(sum(p.amount), 0);

-- Must return 0 rows: no donation is allocated beyond its amount.
SELECT a.donation_id FROM app.donation_allocations a JOIN app.donations d ON d.id = a.donation_id
GROUP BY a.donation_id, d.amount HAVING sum(a.amount) > d.amount;

-- Receipt numbers per year have no gaps.
SELECT fiscal_year, last_value,
       (SELECT count(*) FROM app.receipts r WHERE r.receipt_no LIKE 'RCPT-' || c.fiscal_year || '-%') AS receipts
FROM app.receipt_counters c;      -- last_value must equal receipts
```

| Drill date | Source | Restore time | Result | By |
|---|---|---|---|---|
| 2026-11-25 | local `hope_erp`, logical dump → PostgreSQL 18 | under a minute (18 tables, tiny data set) | row counts identical, 0 mismatches, 15 triggers | development |

## 7. Monitoring and routine checks

Watch: request rate / error rate / duration per route, queue depth and oldest job age,
database pool saturation, 5xx spikes, and these log events:

| Log field | Meaning | Action |
|---|---|---|
| `alert: "job-dead-letter"` | A background job failed all five attempts. | Read the error; fix the cause; the user re-triggers the action. |
| `AUTH_REFRESH_REUSE` (audit action) | A stolen or replayed session token was presented. | Treat as an account compromise (§5). |
| many `AUTH_LOGIN_FAILED` | Password guessing. | Check the source IP; the account locks itself after five failures. |
| `storage` not `ready` at start-up | Object storage unreachable or not configured. | Receipts, reports and photos will fail until fixed. |

```sql
-- Slowest statements
SELECT calls, round(total_exec_time) AS total_ms, round(mean_exec_time, 1) AS mean_ms, left(query, 90)
FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT 10;
-- Dashboard figures: when were they last refreshed? (should be within ~10 minutes)
SELECT refreshed_at, now() - refreshed_at AS age FROM app.dashboard_refreshes;
-- Imports that never finished
SELECT id, filename, status, created_at FROM staging.import_batches
WHERE status NOT IN ('committed', 'failed') AND created_at < now() - interval '1 day';
```

## 8. Common problems

| Symptom | Likely cause | Fix |
|---|---|---|
| Receipt stays on "Generating PDF" | Worker not running, or it cannot reach storage. | `logs worker`; check `VALKEY_URL`, `S3_*`. |
| Photo upload fails in the browser | Bucket CORS rule missing, or `STORAGE_PUBLIC_HOST` not set (blocked by the page's security policy). | §2. |
| Emails not arriving | `SMTP_URL` wrong, or the sending domain lacks SPF/DKIM. | Check the worker log for the email job. |
| Everyone is signed out | JWT keys changed, or the clock on a server is wrong. | §5; check NTP. |
| "Too many requests" for one user | 300 requests a minute per account is the limit. | Usually a script; talk to the user. |
| Dashboard figures look old | The refresh job is not running. | Third query in §7; restart the worker. |
| Map is blank | The tile server is unreachable or blocked. | Set `MAP_TILE_URL` to a provider you have an agreement with. |

Development and test commands are in the repository `README.md`
(`npm test`, `npm run test:e2e`, `npm run test:perf`, `npm run smoke:documents -w backend`).

## 9. Administrator guide

**Roles.** *Admin* manages users and sees everything. *Finance* handles donors, donations,
payments, allocations and receipts. *Project manager* handles projects, beneficiaries, photos
and completion reports. *Viewer* can only read. **Everyone** must use an authenticator app (two-step verification for every role).

**Adding a colleague.** Users → New user → give them the temporary password in person or by
phone. At first sign-in every new user scans a QR code with an authenticator app and
is shown ten recovery codes: they must keep those somewhere safe.

**Someone lost their phone.** Users → the person → Reset authenticator. They enrol again at next
sign-in. **Someone left.** Users → the person → Deactivate. Their sessions end at once; nothing
they recorded is deleted.

**Nothing financial is ever deleted.** A wrong payment is *reversed* (with a reason). A wrong
receipt is *voided* (with a reason) and a new one issued; the voided number is not reused. A
donor is *removed* from the lists but their donations and receipts stay.

**Receipts** are for the amount paid so far. If more is paid later, void the receipt and issue
a new one for the full amount.

**Allocating donations.** Allocations → drag a donation onto a project (or use Allocate) → choose
the amount. A donation can be split across projects; it can never be allocated beyond its
amount, and completed or cancelled projects cannot receive more.

**Completion report.** Mark the project completed, upload at least one "after" photo, then
Reports → choose the project → write the summary → Generate.

**Importing the old spreadsheet.** Admin → Import → download the template to see the columns →
upload a CSV. You get a report first: what will be created, which donors were matched, which
names look like duplicates (you decide), and which rows are rejected and why. Nothing is saved
until you press Import, and then either every row is imported or none is.

**Who did what.** Admin → Audit log. Every change shows who made it, when, from which address,
and the values before and after. It cannot be edited by anyone, including administrators.
