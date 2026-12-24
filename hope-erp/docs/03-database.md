# 03 — Database specification (PostgreSQL)

> Source of truth for the schema is `db/migrations/*.sql` (`0001_init.sql` to `0069`). This file explains it.
> Sections 1–9 describe the initial schema (`0001`); **section 10 lists everything later migrations changed**, and wins where the two differ.
> The initial migration has been executed and tested on PostgreSQL 16; it uses no features newer than 16, so it runs on 16–19.
> Production target: **PostgreSQL 18**.

## 1. Conventions

| Rule | Detail |
|---|---|
| Schema | Everything lives in schema `app`. Connections set `search_path = app, public`. |
| Primary keys | `uuid DEFAULT gen_random_uuid()`. On PG ≥ 18 a later migration may switch defaults to `uuidv7()`. |
| Human codes | Separate unique text columns: `donor_code` `DN-000123`, `project_code` `HP-2026-0042` or a serial `FH01178-026` (`project-serials.md`), `receipt_no` `RCPT-2026-000184`, `report_no`. |
| Money | Domain `money_amount` = `numeric(14,2) CHECK (>= 0)`. Domain `currency_code` = `char(3)` upper-case ISO-4217. Default currency `PKR`. |
| Timestamps | `created_at` / `updated_at timestamptz` default `now()`; `updated_at` maintained by `touch_updated_at()` trigger. |
| Soft delete | Only `donors.deleted_at`. Financial tables are never deleted (`ON DELETE RESTRICT`). |
| Enums | `payment_status`, `project_status`, `receipt_status`, `image_stage`. Add values with `ALTER TYPE … ADD VALUE` in a new migration. `user_role` and `payment_method` were enums in `0001`; since `0007` they are text foreign keys to `roles` and `payment_methods` (§10). |
| Extensions | `pgcrypto`, `pg_trgm`, `citext`. |

## 2. Entity relationships

```mermaid
erDiagram
  DONORS ||--o{ DONATIONS : gives
  CAMPAIGNS |o--o{ DONATIONS : groups
  DONATIONS ||--o{ PAYMENTS : "paid by"
  DONATIONS ||--o{ DONATION_ALLOCATIONS : "split into"
  PROJECTS ||--o{ DONATION_ALLOCATIONS : "funded by"
  DONATIONS ||--o{ RECEIPTS : "evidenced by"
  PROJECTS ||--o{ BENEFICIARIES : serves
  PROJECTS ||--o{ PROJECT_IMAGES : "documented by"
  PROJECTS ||--o| COMPLETION_REPORTS : "closed by"
  USERS ||--o{ REFRESH_SESSIONS : holds
```

## 3. Tables

| Table | Purpose | Key constraints |
|---|---|---|
| `users` | Staff accounts | `email citext UNIQUE`; `password_hash` (argon2id); `role user_role`; `totp_secret_enc bytea`; `failed_logins`, `locked_until` |
| `refresh_sessions` | Refresh tokens (hashed) | `token_hash bytea UNIQUE` (sha256); `family_id` for reuse detection; `revoked_at` |
| `donors` | Donor profiles | `donor_code UNIQUE`; partial unique email where active; trigram index on `full_name`; `country char(2)` |
| `campaigns` | Optional grouping | `name UNIQUE`; `ends_on >= starts_on` |
| `donations` | Pledge/gift | `amount > 0`; `amount_paid <= amount`; `status payment_status` (**derived — never set from API**); `idempotency_key uuid UNIQUE` |
| `payments` | Money received | `amount > 0`; `is_reversed` instead of delete; unique `(method, transaction_ref)` when ref present |
| `projects` | Work items | `project_code UNIQUE`; lat/long range checks; `maps_url` must start `https://`; `status='completed'` ⇒ `completion_date NOT NULL`; `progress_pct 0..100` |
| `beneficiaries` | Families served | `family_count > 0`; `contact_enc bytea` (app-encrypted) |
| `donation_allocations` | Donation ↔ project split | `UNIQUE (donation_id, project_id)`; sum per donation ≤ donation amount (trigger) |
| `receipt_counters` | Per-year counter | PK `fiscal_year` |
| `receipts` | Issued receipt PDFs | `receipt_no UNIQUE`; one non-voided receipt per donation (partial unique index); `voided ⇒ voided_reason`; `sha256 bytea` |
| `completion_reports` | One per project | `project_id UNIQUE`; `families_served >= 0` |
| `project_images` | Before/during/after photos | MIME in jpeg/png/webp; `bytes ≤ 10 MiB`; `storage_key UNIQUE` |
| `audit_log` | Append-only change log | identity PK; BRIN on `occurred_at`; app role has no UPDATE/DELETE |

## 4. Triggers & functions (business rules)

| Object | Fires on | Behaviour | API mapping |
|---|---|---|---|
| `sync_donation_paid()` / `payments_sync` | AFTER INSERT/UPDATE/DELETE on `payments` | Locks the donation row, recomputes `amount_paid` from non-reversed payments, sets status `pending` / `partially_paid` / `paid`. Raises `check_violation` if paid > amount. | 23514 → 422 `payment-exceeds-donation` |
| `check_allocation_total()` / `allocations_guard` | AFTER INSERT/UPDATE on `donation_allocations` | Locks donation row; raises `check_violation` if allocations sum > donation amount. | 23514 → 422 `allocation-exceeds-donation` |
| `next_receipt_no(date)` | called explicitly | Upserts `receipt_counters` and returns `RCPT-YYYY-NNNNNN`. Gap-free only when called in the same tx as the receipt insert. | — |
| `audit_row()` | AFTER I/U/D on users, donors, donations, payments, projects, donation_allocations, receipts, completion_reports | Writes old/new JSON (minus `password_hash`), actor from `app.user_id`, IP from `app.client_ip`. | — |
| `touch_updated_at()` | BEFORE UPDATE on users, donors, campaigns, donations, projects | Sets `updated_at = now()`. | — |

**Verified behaviour** (test with these in integration tests):
1. Donation 100,000 → payment 40,000 → `amount_paid=40000`, `status=partially_paid`.
2. + payment 60,000 → `status=paid`.
3. + payment 1 → error `Payments (100001.00) exceed donation amount (100000.00)`.
4. `next_receipt_no('2026-08-03')` twice → `RCPT-2026-000001`, `RCPT-2026-000002`.
5. Trigram: `WHERE full_name % 'Aly Kan'` matches `Ali Khan`.

## 5. Reporting objects

- `v_project_funding` — per project: `allocated`, `funding_gap`, `donor_count`.
- `mv_dashboard_monthly` — per month+currency: `donations`, `pledged`, `collected`, `donors`. Unique index allows `REFRESH MATERIALIZED VIEW CONCURRENTLY`; a BullMQ repeatable job refreshes it every 10 minutes.

## 6. Indexes (each tied to a query)

| Index | Serves |
|---|---|
| `donors_name_trgm_idx` (GIN trgm) | ⌘K / donor fuzzy search |
| `donors_email_uq` (partial) | Dedup among active donors |
| `donations_donor_idx (donor_id, donation_date DESC)` | Donor timeline |
| `donations_outstanding_idx` (partial on pending/partially_paid) | Outstanding widget |
| `payments_txref_uq` (partial) | Duplicate bank ref prevention |
| `projects_status_idx (status, completion_date DESC)` | Kanban, reports |
| `allocations_project_idx` | Funding gap |
| `project_images_project_idx (project_id, stage, sort_order)` | Gallery |
| `audit_log_time_brin` | Audit time ranges |
| `refresh_sessions_user_idx` (partial active) | Session list / sign-out-everywhere |

Keyset pagination for donation lists orders by `(donation_date DESC, id DESC)`. If a list query is slow, add a composite index matching its exact `WHERE` + `ORDER BY` in a new migration.

## 7. Roles & privileges

| Role | Use | Privileges |
|---|---|---|
| `hope_migrator` | CI migrations only | Owns schema `app` |
| `hope_app` | API + workers | SELECT/INSERT/UPDATE all tables; DELETE only on `refresh_sessions`, `project_images`, `beneficiaries`; **no** UPDATE/DELETE on `audit_log`; `statement_timeout=15s` |
| `hope_readonly` | Reporting/BI | SELECT only, read-only transactions |

`REVOKE ALL ON SCHEMA public, app FROM PUBLIC`. `pg_hba.conf`: `hostssl … scram-sha-256` only. Clients use `sslmode=verify-full` in production.

## 8. Operations

- **Pooling:** PgBouncer transaction mode; API pool max 10 per instance. Because of transaction pooling, use `set_config(..., true)` (transaction-local) — never session-level `SET`.
- **Tuning baseline (4 vCPU/16 GB):** `shared_buffers=4GB`, `effective_cache_size=12GB`, `work_mem=32MB`, `random_page_cost=1.1`, `shared_preload_libraries='pg_stat_statements'`, `log_min_duration_statement=250ms`, `idle_in_transaction_session_timeout=30s`.
- **Backups:** pgBackRest (or managed PITR), WAL to another region, RPO ≤ 5 min, RTO < 1 h, monthly automated restore test.
- **Consistency check (must return 0 rows):**
  ```sql
  SELECT d.id FROM app.donations d
  LEFT JOIN app.payments p ON p.donation_id = d.id AND NOT p.is_reversed
  GROUP BY d.id HAVING d.amount_paid <> COALESCE(sum(p.amount),0);
  ```

## 9. Spreadsheet import (build-plan M7)

1. Upload CSV → load into `staging.*` tables (all `text` columns).
2. Normalise: trim, phone/country codes, parse dates and amounts; mark invalid rows with a reason.
3. Dedupe donors: exact email, then `similarity(full_name) > 0.8` → manual review list.
4. Dry-run report (create / merge / reject counts) shown in the portal.
5. Commit in a single transaction with `app.user_id` set and audit action tagged `IMPORT`.

## 10. Changes after `0001` (migrations `0002`–`0069`)

Index migrations marked *concurrent* hold one `CREATE INDEX CONCURRENTLY` statement and start with `-- migrate:no-transaction`.

| Migration | What it changed |
|---|---|
| `0002_codes_and_auth_tokens` | `next_donor_code()` (`DN-000001`, sequence `donor_code_seq`), `project_counters` + `next_project_code(date)` (`HP-YYYY-NNNN`), `password_reset_tokens` (sha256, single use), `mfa_recovery_codes` (argon2 hashes, single use). `hope_app` may DELETE from the last two. |
| `0003_dashboard_refresh` | `dashboard_refreshes` (one row: last refresh) and `refresh_dashboard()`, a SECURITY DEFINER function `hope_app` may only EXECUTE, because it cannot REFRESH a view it does not own. |
| `0004_import_staging` | Schema `staging`: `import_batches`, `import_rows` (raw text cells plus analysis). `audit_row()` records the transaction-local `app.audit_action` (the import sets `IMPORT`) in place of INSERT / UPDATE / DELETE. |
| `0005_impersonation` | `impersonations` (actor, target, expiry). `super_users` was created here and dropped again in `0007`. |
| `0006_impersonation_modes` | `impersonations.can_write`; `audit_log.on_behalf_of`, filled from the transaction-local `app.on_behalf_of`. |
| `0007_roles_and_lookups` | `roles` (`is_super`, `mfa_required`), `permissions`, `role_permissions`, `payment_methods`, `status_labels` (label, tone, order per kind). `users.role` and `payments.method` become text foreign keys; enums `user_role` and `payment_method` dropped. Role `super_admin`; trigger `users_guard_super_role`: only a super admin grants or removes that role. Read-only for `hope_app`. |
| `0008`, `0009` | *Concurrent* indexes on the new foreign keys: `users_role_idx`, `payments_method_idx`. |
| `0010_user_avatars` | `users.avatar_key`. |
| `0011_impersonation_heartbeat` | `impersonations.last_seen_at`, `end_reason` (`ended`, `closed`, `expired`, `revoked`). |
| `0012_status_tones` | One tone per project status, for the dashboard pipeline. |
| `0013`–`0016` donor contact encryption | `donors.email_enc` / `phone_enc` (AES-256-GCM) and `email_hash` / `phone_hash` (HMAC blind index). *Concurrent* `donors_email_hash_uq` (one active donor per email, replaces `donors_email_uq`) and `donors_phone_hash_idx`. `0016` drops the plain `email` and `phone` columns and removes their values from audit history; it refuses to run until `npm run db:encrypt-donor-contacts` has encrypted every donor. |
| `0017_more_lookup_labels` | `status_labels` kinds `audit_table`, `audit_action`, `timeline_event`; import status wording; tone `primary`. |
| `0018_security_monitoring` | `security_events` (90-day retention, BRIN on time), `security_anomalies` (one open row per kind + subject), `ip_blocks` (GiST on `network`). Permission `security:manage`, held by `super_admin` only. Labels for the Anomalies screen. |
| `0019_notifications` | `notification_kinds`, `role_notification_kinds`, `notifications` (bigint ids, BRIN on `created_at`), `notification_reads`, `notification_cursors`. Trigger `notifications_notify` sends `pg_notify('hope_notifications')` with ids only, delivered on commit. |
| `0020`–`0026` | *Concurrent* list and search indexes: `donors_list_idx` (partial, not deleted), `donations_list_idx`, `payments_list_idx`, `receipts_list_idx`, `projects_list_idx`, `donors_code_trgm_idx`, `donations_outstanding_totals_idx` (index-only outstanding total). |
| `0027_mfa_replay_guard` | `mfa_guard`: last accepted TOTP time step per user, so a code is accepted once. |
| `0028_mfa_used_tickets` | `mfa_used_tickets`: the jti of each sign-in ticket that completed a sign-in; rows older than the 5-minute ticket life are purged. |
| `0029_mfa_required_for_all_roles` | `roles.mfa_required` true for every role, and true by default for new roles. |
| `0030_donor_portal` | `donor_accounts` (a donor's own sign-in: encrypted email + blind index, optional password hash, optional `google_sub`, `donor_id` set once the address is verified), `donor_sessions` (rotating refresh tokens), `donor_email_tokens` (single-use confirm / reset links, hashed), `donation_media` (photos as WebP, videos MP4/WebM up to 100 MB; audited by trigger). Notification kind `donor_registered`; audit labels. `donor_accounts` has no row trigger (it holds a password hash and changes at every sign-in): the API writes named audit entries. |
| `0031_project_completion_note` | `projects.completion_note`: the reason given when a project was completed with less allocated than its estimated cost (NULL otherwise). Audit label `project_completed_underfunded`. |
| `0032_lookups_and_donation_sheet` | Lookup tables `project_names`, `project_types`, `donation_sources` (code, label, order, active), seeded from the club's tracking sheet. `payment_methods` gains `bank_name`, `account_title`, `account_number`, `details` and three entries (HC UBL, JazzCash, Easypaisa). `donations` gains `record_no` (sequence `donation_record_no_seq`; started at 14477, restarted at 1 by `0045`), `beneficiary_name`, `notes`, `payment_mode`, `source_code`, `reference_code`, `received_via`. `donors.gender`. Status kinds `gender` and `payment_mode`. |
| `0033`, `0034` | *Concurrent* indexes: `donations_record_no_uq` (unique) and `donations_source_idx`. |
| `0035`, `0036` | *Concurrent.* `payments_txref_active_uq` on `(method, transaction_ref)` for payments that are not reversed replaces `payments_txref_uq`: a reversed payment no longer blocks its Transaction ID. |
| `0037_announcements` | `announcements` (title, plain-text body, `published_at`, `expires_on` = last day shown, `withdrawn_at` / `withdrawn_by`, `created_by`, `updated_by`; audited by trigger) and `announcement_reads` (announcement × donor account). Permission `announcements:manage` for `super_admin` and `admin`. `hope_app` has no DELETE on either table: announcements are withdrawn. Audit label `announcements`. |
| `0038`–`0040` one donor account per mailbox | `donor_accounts.mailbox_hash`: the blind index of the address in canonical form (Gmail: dots and `+tag` ignored, `googlemail.com` = `gmail.com`; other providers: lower-cased only). `0039` *concurrent* unique index `donor_accounts_mailbox_hash_uq`; `0040` makes the column NOT NULL and refuses to run until `npm run db:backfill-donor-mailboxes` has filled existing accounts. Audit labels `donor_google_replaced`, `donor_google_refused`. |
| `0041`–`0042` security assessment of 1 Dec 2026 | `payments.idempotency_key` (uuid, NULL for payments recorded with their donation, imports and older rows) with the *concurrent* partial unique index `payments_idempotency_key_uq`: a retried payment form records one payment. `0041` also reduces stored probe events (`security_events.detail`, `security_anomalies.details`) to rule and field: the typed value is no longer kept. |
| `0043`–`0044` data scope (4 Dec 2026) | `roles.data_scope` (`all` / `own`, default `own`; check `roles_super_sees_all`: the super admin is always `all`). `hope_app` may update that column only. Permission `roles:manage` (super admin), status labels kind `data_scope`, audit action `role_scope_changed`. The `admin` role is relabelled "Manager Operations". `0044`: *concurrent* index `donations_owner_list_idx (created_by, donation_date DESC, id DESC)` for the list of a user who sees only their own donations. |
| `0045_donation_record_no_from_one` (4 Dec 2026) | Record No starts at 1: the tracking sheet was a reference for the form's structure, not a numbering to continue. Existing donations are renumbered 1..N in their previous order (audit action `RECORD_NO_RENUMBERED`), and `donation_record_no_seq` continues from N + 1 (`START`/`MINVALUE` 1). Refuses to run if old numbers already overlap 1..N. |
| `0046_donor_identity` (16 Dec 2026) | `donor_accounts`: email columns nullable (an account set up from a staff code has none), `activated_by_code_at`, checks `donor_accounts_linked_proven`, `donor_accounts_email_columns`, `donor_accounts_has_identity`. New tables `donor_access_codes` (keyed hash of the setup code, `expires_at`, `attempts`, `used_at`, `revoked_at`; one live code per donor), `donor_link_requests` (account × donor, `pending` / `confirmed` / `rejected` / `cancelled`; audited), `project_status_history` (written by the SECURITY DEFINER trigger `record_project_status`, back-filled from the audit log; `hope_app` reads only) and `data_backfills` (markers of finished data steps). `completion_reports.donor_storage_key`, `donor_sha256`: the donors' copy. Notification kind `donor_link_request`; status kinds `portal_access`, `donor_link_status`, `donor_journey_step`; audit labels. |
| `0047_donor_report_download_label` | Audit label `donor_report_downloaded`. |
| `0048`–`0049` one donor per phone number, from 16 Dec 2026 on | `0048` refuses to run until `npm run db:rehash-donor-phones` has recomputed every phone hash in the canonical form (marker `donor_phone_hash_v2` in `data_backfills`). It adds `donors.phone_shared_before_rule` and sets it on the active donors that already shared a number: they are kept as they are (owner's decision). `0049` *concurrent* unique index `donors_phone_hash_uq` on active donors not so marked. `donors_phone_hash_idx` stays for exact lookups. |
| `0050` staff invitations | `users.password_hash` nullable: NULL until the invited person chooses a password (such an account cannot sign in). `password_reset_tokens.purpose` `'reset'`/`'invite'` (default `'reset'`), with a partial index for the latest invitation per user. Audit labels for invitations and emailed admin resets. |
| `0051` receipts on WhatsApp | `receipts.whatsapp_sent_at` (last send WhatsApp accepted; the receipt status stays about email). Audit label `receipt_whatsapp_sent` (each send, with the masked number and Whatix's message id). |
| `0052` project managers add and update | Data only, no table change. New permissions `records:remove` (removing donors, beneficiaries, photos and videos) and `allocations:reduce` (lowering an allocation) for super admin, Manager Operations and Finance. Project managers get `donors:write`, `donations:write`, `payments:write` and `allocations:write`. |
| `0053` project managers issue receipts | Data only: `receipts:issue` for project managers. |
| `0054` Finance sees all records | Data only: `roles.data_scope = 'all'` for Finance. A super admin can still change it in Admin → Roles. |
| `0055` project types belong to projects | `project_types.project_code` → `project_names` (NULL = not linked yet); names unique per project (`project_types_project_label_uq`, NULLS NOT DISTINCT). Types starting with "Water" are linked to Water. `projects.project_type` may be NULL: a project whose name has no types. |
| `0056` vendors | `vendors`: `vendor_code` from `next_vendor_code()` (`VN-000001`…); phone, account title and account number encrypted (`*_enc`); image keys; `is_active`. No DELETE grant, and no access for `hope_readonly`. `projects.vendor_id` (optional). Permission `vendors:manage` for super admin and Manager Operations. |
| `0057` project serials | `project_series` (H, M, S; `last_number` NULL until entered); `project_types.serial_series`; `projects.serial_series`, `serial_no`, `serial_year`, unique per series and number; `project_code` unique only without a serial. `project_serial()` builds the text and a trigger on `donation_allocations` keeps its donor count current. Adds the types H-Full, H-Half, M-Full, M-Half and Solar, not linked to a project. |
| `0058` project serial start | Last numbers used in the club's Excel file: H 183, M 1060, S 50. The number in a serial has at least 2 digits. |
| `0059` donation project choice | `donations.project_name_code` and `project_type_code`: the project name and type a donation was given for. A type needs a name. Money is still allocated only through `donation_allocations`. |
| `0060` no duplicate records | `create_requests`: the Idempotency-Key each new project or vendor form was sent with, a keyed hash of the form, and the record it made. `vendors.phone_hash`, unique: one vendor per phone number. |
| `0061` record revisions | `revision` on donors, donations, payments, projects and vendors, raised by the `*_version` triggers when the record itself is edited. Totals, serial donor counts and re-encrypted contacts don't raise it, and the audit log leaves it out. |
| `0062` donation form | `donation_form_links`: one open link per user, token hashed and encrypted, `closed_at`. `donation_submissions`: a form a donor sent, owned by the link's user (`owner_id`), contacts encrypted, `pending` → `accepted` (with its `donation_id`) or `rejected`. `donation_proofs`: the donor's payment slip on a donation (WebP or PDF); `uploaded_by` NULL means the donor sent it. DELETE is granted on proofs only. Notification kind `donation_submitted`, for every role with `donations:write`. |
| `0063` donor submissions | `reference_key()`: a reference number without spaces, dashes and case. `donation_submissions`: `transaction_ref` required; `donor_id` for one sent from the donor portal (then no `link_id`, no contacts, and `owner_id` may be NULL). Its audit trigger, `audit_row_without()`, leaves out everything the donor typed. DELETE is granted, and `guard_submission_delete` allows it only for submissions rejected more than 90 days ago. |
| `0064` payment reference index | Index on `reference_key(transaction_ref)` of payments that are not reversed. |
| `0065` receipt WhatsApp number | `receipts.whatsapp_from`: the sending service's id of the number a receipt last went out from; NULL is the default number. |
| `0066` Assistant Manager and shared scope | `roles.data_scope` may be `role` (records of anyone with the same role): project managers. Manager Operations becomes `all`. Role `assistant_manager`; `users.assistant_since` and the generated `users.effective_role`; check `users_assistant_is_appointed` (never an account's own role). Permission `settings:manage`. |
| `0067` vendor portal and review | `vendor_accounts` (key: the vendor), `vendor_sessions`, `vendor_access_codes`. `project_uploads`: photos and videos in review; its id becomes the id in `project_images` or the new `project_videos`. `family_submissions`: contact encrypted, `beneficiary_id` once approved. No row triggers on these except `project_videos`: the API writes named audit entries. Permission `media:review`; notification kinds `media_submitted`, `families_submitted`; labels `review_status`. |
| `0068` project messages | `project_messages` (one send), `project_message_files` (its photos and videos; both ids NULL once deleted from the project), `project_message_recipients` (one WhatsApp message per donor: the work list of the sender). Permission `projects:message`; labels `message_status`. |
| `0069` upload source | `project_uploads.source_key`: the address the browser uploaded to, unique. The id no longer comes from it. NULL on earlier rows. |

Corrections to the sections above:

- **§3 `users`:** `role` is text referencing `roles(code)`; `avatar_key` added.
- **§3 `donors`:** no plain `email` or `phone`. Uniqueness and exact search use the hashes; searching by part of an address is not possible.
- **§3 `payments`:** `method` is text referencing `payment_methods(code)`.
- **§3 `audit_log`:** `on_behalf_of` added.
- **§6:** `donors_email_uq` is replaced by `donors_email_hash_uq`. Each list's sort order has its own index (`0020`–`0024`).
- **§7 `hope_app`:** also SELECT-only on the lookup tables (`roles`, `permissions`, `role_permissions`, `payment_methods`, `status_labels`, `notification_kinds`, `role_notification_kinds`). The login roles are created without passwords (`db/bootstrap/roles.sql`).
- **§5:** list screens compute project funding per listed row with `JOIN LATERAL`; `v_project_funding` stays for reporting.
