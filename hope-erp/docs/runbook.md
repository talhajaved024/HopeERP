# HOPE Club ERP — runbook and admin guide

For whoever operates the system (sections 1–8) and for HOPE Club's administrators (section 9).

Production is `https://hope.brandmatrix.net`, on the owner's shared Hostinger VPS since 16 December 2026. This file
says what runs, what to watch and what to do. The exact server commands (state, logs, deploy, backup, restore,
rebuild) are in `deployment-hostinger.md`, under Operations, Troubleshooting and "Rebuild on a new server".

`docker-compose.prod.yml` in the repository root is the earlier reference layout for managed hosting (managed
PostgreSQL, PgBouncer, an image registry). It isn't used in production.

## 1. What runs where

Layout: `deploy/hostinger/compose.yaml`. Everything lives under `/opt/hope-erp` on the server.

| Piece | Container | Role |
|---|---|---|
| Web server | Nginx on the host | HTTPS for `hope.brandmatrix.net` and `files.hope.brandmatrix.net`. |
| Portal | `portal-a`, `portal-b` | Next.js staff and donor portal. Browsers talk to it, and to the file store through signed links. |
| API | `api-a`, `api-b` | Express API. Portal A uses API A, portal B uses API B, so one lane serves while the other is replaced. |
| Worker | `worker` | Background jobs: receipt and report PDFs, email, photo processing, imports, dashboard refresh. |
| Migrate | `migrate` | Applies `hope-erp/db/migrations` as the schema owner, then stops. Run by every deployment. |
| Valkey | `valkey` | Rate limits and the job queue. |
| PostgreSQL 18 | `postgres` | The data, in `/opt/hope-erp/database`. No PgBouncer. Not reachable from outside. |
| File store | `storage` (Versity Gateway) | Receipt and report PDFs, photos, videos, profile pictures and vendor images, as plain files in `/opt/hope-erp/files`. |

The API, worker and portal containers run as non-root users.

## 2. Configuration

Production settings are in one file, `/opt/hope-erp/.env` (root only, mode 600), written once by
`deploy/hostinger/new-env.sh`. A copy belongs in a password manager: without it the backups can't be read. It never
goes into Git or chat. The API refuses to start with invalid settings and prints every problem at once. Containers read
the file only when they are created.

| Setting in the file | Notes |
|---|---|
| `DOMAIN`, `FILES_DOMAIN` | The portal's address and the file store's address. `compose.yaml` builds the API's and portal's URLs from them. |
| `POSTGRES_PASSWORD`, `DB_APP_PASSWORD`, `DB_MIGRATOR_PASSWORD` | The database superuser, `hope_app` (API and worker) and `hope_migrator` (migrations). |
| `VALKEY_PASSWORD` | Letters and digits only. |
| `COOKIE_SECRET`, `PASSWORD_PEPPER` | 32 random bytes each. |
| `FIELD_ENCRYPTION_KEY` | 32 bytes, base64. Encrypts donor and vendor phone numbers, donor emails, vendor bank details, beneficiary contacts and authenticator secrets. |
| `JWT_PRIVATE_KEY`, `JWT_PUBLIC_KEY` | Ed25519, newlines as `\n`. |
| `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY` | The file store's credentials. |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `MAIL_FROM` | All email goes out through Gmail. `SMTP_URL` is the alternative; Gmail wins when both are set. |
| `CLAMAV_URL` | Set in `compose.yaml`, not in `.env`: the virus scanner for uploaded PDFs. |
| `WHATSAPP_API_KEY` | Optional. Receipts on WhatsApp through Whatix. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional, both or neither. "Continue with Google" for donors. |
| `SECURITY_ALLOWLIST` | Optional. Addresses never blocked automatically, such as the office's fixed IP. |
| `ORG_NAME`, `MAP_TILE_URL` | Optional. The other `ORG_*` settings aren't passed to production: receipts use the built-in club details. |

Every variable the API accepts is listed in `02-backend.md` §3 and in the root `.env.example`.

**Changing `PASSWORD_PEPPER` invalidates every password. Changing `FIELD_ENCRYPTION_KEY` makes everything it encrypts
unreadable.** Neither is rotated casually: see §5.

The file store's bucket and its upload rule (CORS) are set up by `dist/prepare-storage.js`, which every deployment runs.

## 3. Deploying a release

Releases are automatic. Nobody deploys by hand.

1. The owner pushes to `main`.
2. GitHub's **Verify** checks run (about 10–15 minutes). If any fails, nothing is deployed.
3. When all pass, the `production` branch moves to that commit.
4. Within 2 minutes the server's timer runs `deploy/hostinger/update.sh`: a database snapshot, new migrations, then the
   two lanes one at a time. Nobody is signed out, and open tabs offer a reload.

To check: `https://hope.brandmatrix.net/bff/version` shows the first 12 characters of the live commit. On the server,
`/opt/hope-erp/.update-status` shows the last result.

Migrations must work with the previous release too (add first, remove later), because the old lane keeps serving
while the new one starts.

The first super admin was created with `dist/create-super-admin.js` (`deployment-hostinger.md`, step 7).
`npm run db:seed` is for development only.

## 4. Rolling back

Push a revert of the bad commit to `main`. It takes the same route as any release.

An application rollback never needs a schema rollback, because migrations only add. If a migration itself is wrong,
fix it with a new numbered migration; never edit an applied one. If data was damaged, restore a backup (§6), with
Claude.

## 5. Rotating keys and secrets (every 90 days, or at once after a suspected leak)

Change the value in `/opt/hope-erp/.env`, then recreate the containers that use it, one lane at a time. Update the
copy in the password manager.

| Secret | How | Effect on users |
|---|---|---|
| Database passwords | Change the role's password in PostgreSQL and in the file, recreate worker and API. | None. |
| `JWT_*` key pair | Generate a new Ed25519 pair, recreate worker and API. | Everyone is signed out within 15 minutes and signs in again. |
| `COOKIE_SECRET` | Recreate worker and API. | Open pages may need a refresh. |
| File store keys, Gmail app password, WhatsApp key, Google secret | Issue new, recreate, revoke old. | None. |
| `PASSWORD_PEPPER` | Only after a confirmed compromise. | **Every password must be reset.** |
| `FIELD_ENCRYPTION_KEY` | Only with a re-encryption script written for the purpose. | Without it: donor, vendor and beneficiary contacts, vendor bank details and authenticators are lost. |

No rotation has been rehearsed in production yet.

After a suspected account compromise: Users → the person → *Sign out everywhere*, then *Send password reset email*. If
the phone may be involved, also *Reset two-step verification*. If their mailbox may be compromised, *Deactivate* the
account instead: the reset link goes to that mailbox.

## 6. Backups and restore

**What exists.** `hope-erp-backup.timer` takes a checked `pg_dump` every night at 02:30 (14 kept), and every deployment
takes one first (10 kept), in `/opt/hope-erp/backups`. The files are in `/opt/hope-erp/files`.

**What is missing.** Three gaps are open:
- Backups and files are on the same disk as the live data. **Losing that disk loses everything.** An off-server copy
  isn't set up yet.
- A restore of a production backup has never been rehearsed.
- Up to a day of data can be lost, because dumps are nightly. The original policy (`03-database.md` §8: continuous
  archiving, at most 5 minutes lost, back within an hour) isn't built.

The files matter as much as the database: there is no "make this PDF again" action, so a lost receipt file can only be
replaced by voiding the receipt and issuing a new one.

**Restore:** `deployment-hostinger.md`, Operations and "Rebuild on a new server". Do it with Claude.

**Restore drill, monthly once the off-server copy exists.** A backup that has not been restored is not a backup.

1. Restore last night's dump to a scratch server, never over production.
2. Run the checks below against it. `db/restore-test.ps1` does this for the development database and is the reference:
   it restores into a throwaway server, compares row counts table by table and runs the money check.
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

No outside monitoring or alerting is set up: someone has to look. Super admins see attacks and blocked addresses in
Admin → Anomalies. In the logs, look for 5xx answers and these events:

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
| Receipt stays on "Generating PDF" | Worker not running, or it cannot reach storage. | Look at the `worker` container's log, then the `storage` container. |
| Photo upload fails in the browser | `files.hope.brandmatrix.net` unreachable, or the bucket's CORS rule missing. | Open that address; run the deployment again (§2). |
| Emails not arriving | Gmail app password revoked, Gmail's daily limit reached (about 500 messages), or the message is in spam. | Check the worker log for the email job. |
| "The WhatsApp service refused this server" | Whatix doesn't allow the server's address, or the key is wrong. | `deployment-hostinger.md`, "WhatsApp is refused". |
| Everyone is signed out | JWT keys changed, or the clock on a server is wrong. | §5; check NTP. |
| "Too many requests" for one user | 300 requests a minute per account is the limit. | Usually a script; talk to the user. |
| Dashboard figures look old | The refresh job is not running. | Second query in §7; restart the worker. |
| Map is blank | The tile server is unreachable or blocked. | Set `MAP_TILE_URL` to a provider you have an agreement with. |

Development and test commands are in the repository `README.md`
(`npm test`, `npm run test:e2e`, `npm run test:perf`, `npm run smoke:documents -w backend`).

## 9. Administrator guide

**Roles.** What each role can do:

| Role | Can do |
|---|---|
| Super admin | Everything. Also Anomalies (security) and Roles (who sees all records). Hidden from everyone else. |
| Manager Operations | Everything except Anomalies, Roles and super admin accounts: donors, money, projects, vendors, users, lookups, import, announcements, audit log. |
| Finance | Donors, donations, payments, allocations and receipts, including reversing, voiding and removing. Views projects. |
| Project manager | Adds and updates donors, donations, payments, projects and reports, allocates donations, issues receipts. Cannot remove, reverse, void or lower an allocation. |
| Viewer | Reads only. |

**Everyone** signs in with a password and an authenticator app (two-step verification).

**Who sees which records.** A role sees all records or only its own. The super admin and Finance see all. Manager
Operations, Project managers and Viewers see only the donations and donor contacts they recorded themselves; projects
and lookups are shared. A Viewer records nothing, so a Viewer sees no donations until a super admin switches the role
to all records in Admin → Roles.

**Adding a colleague.** Users → Invite user → name, email and role. They get an email with a link that works once, for
one hour. They choose their own password, scan a QR code with an authenticator app and get ten recovery codes, which
they must keep somewhere safe. If the link ran out: the person's menu → Resend invitation.

**Someone forgot their password.** They use "Forgot password?" on the sign-in page, or you choose Users → the person →
Send password reset email. The link works for 5 minutes, and sending it signs them out everywhere. Nobody ever sees or
types another person's password.

**Someone lost their phone.** Users → the person → Reset two-step verification. They set it up again at the next
sign-in. **Someone left.** Users → the person → Deactivate. Their sessions end at once; nothing they recorded is
deleted.

**Nothing financial is ever deleted.** A wrong payment is *reversed* (with a reason). A wrong
receipt is *voided* (with a reason) and a new one issued; the voided number is not reused. A payment cannot be reversed
while the donation has an active receipt: void the receipt first. A donor is *removed* from the lists but their
donations and receipts stay.

**Correcting a payment.** The date, Paid Via and Transaction ID can be corrected while the donation has no active
receipt. The amount never changes: reverse the payment and record it again.

**"This may already be recorded."** The donor already has a donation, or the donation already has a payment, of the same
amount and date. Check first; if it is genuine, choose Save anyway. **"This donation was changed"** (or donor,
payment, project, vendor) means a colleague saved while you were editing: choose Load the latest details, check your
changes and save again.

**Receipts** are for the amount paid so far. If more is paid later, void the receipt and issue
a new one for the full amount. A receipt can be downloaded, emailed or sent on WhatsApp to the donor's number.

**Allocating donations.** Allocations → drag a donation onto a project (or use Allocate) → choose
the amount. A donation can be split across projects; it can never be allocated beyond its
amount, and completed or cancelled projects cannot receive more.

**Lookups** (Admin → Lookups) hold the project names with their types, the Paid Via accounts and the donation sources.
Entries are switched off, never deleted. A type listed under "Not linked yet" isn't offered until it is linked to a
project.

**Project serials** (`FH…`, `FM…`, `FS…`) continue the club's Excel numbering. Before staff use them, choose the day
Excel stops giving out numbers, then check the last numbers in Admin → Lookups → Projects against the file. The rules
are in `project-serials.md`.

**Vendors.** A name and phone number are enough to start; CNIC images, picture and bank details can follow. Only the
super admin and Manager Operations open vendor records. A vendor is switched off, never deleted.

**Vendor access and review.** On the vendor's page, give a sign-in code and pass it on with the Vendor ID. What vendors and staff
send for a project waits under Review until a manager approves it. A rejection needs a reason, which the sender reads.
A forgotten password means a new code.

**WhatsApp to a project's donors.** From the project page. A send that waits says why: a number's daily limit, or a
disconnected number (reconnect it in Whatix). "Not sure it arrived" means: ask the donor before sending again.

**Donors' own portal.** Donors register themselves, or staff who may edit the donor open it → Portal access →
Give setup code. The code is shown once and works for 7 days. When someone registers with a phone number that is already on a donor record, the
request waits under Donors → Portal requests until staff confirm it is the same person.

**Donation form for donors.** Donor submissions → Create my link → share it on WhatsApp. Each staff member has their own
link; it works until they switch it off or replace it. The donor types a phone number, gives their details if they are new,
and sends the donation with the reference number and the payment proof (bank slip or screenshot). Donors with a portal
account can also use Record a donation there.

**Checking a submission.** Donor submissions → open it → compare the details with the proof and with the club's bank account.
*Accept* records the donor (if new), the donation and the payment together. *Reject* records nothing; the donor is not told
automatically, and the form and its proof are deleted after 90 days. The details can't be corrected before accepting: reject
the form, or accept it and correct the donation. You see the forms sent through your own link; Finance and the super admin
see all of them. If a link is misused, choose New link: the old one stops working at once.

**Payment proofs.** In the Donations list, click an amount to see the donor's bank slip. Staff can add one on a new donation
or later on the donation's page. It is not one of the club's numbered receipts. If a PDF is refused because it can't be
checked for viruses, use a screenshot.

**Announcements.** Admin → Announcements writes a message to every donor. It appears in their portal at once, not by
email. It can be corrected or withdrawn, not deleted.

**Completion report.** Mark the project completed, upload at least one "after" photo, then
Reports → choose the project → write the summary → Generate.

**Importing the old spreadsheet.** Admin → Import → download the template to see the columns →
upload a CSV. You get a report first: what will be created, which donors were matched, which
names look like duplicates (you decide), and which rows are rejected and why. Nothing is saved
until you press Import, and then either every row is imported or none is.

**Who did what.** Admin → Audit log. Every change shows who made it, when, from which address,
and the values before and after. It cannot be edited by anyone, including administrators. If your role sees only its own
records, the history of donors and money records is limited to yours.
