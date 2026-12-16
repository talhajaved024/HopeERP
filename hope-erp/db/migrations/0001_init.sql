-- =====================================================================
-- HOPE Club ERP  |  PostgreSQL 16+ schema  |  migration 0001_init
-- =====================================================================
CREATE EXTENSION IF NOT EXISTS pgcrypto;   -- gen_random_uuid(), digest()
CREATE EXTENSION IF NOT EXISTS pg_trgm;    -- fuzzy donor search
CREATE EXTENSION IF NOT EXISTS citext;     -- case-insensitive email

CREATE SCHEMA IF NOT EXISTS app;
SET search_path = app, public;

-- ---------- Enumerated domains --------------------------------------
CREATE TYPE user_role       AS ENUM ('admin','finance','project_manager','viewer');
CREATE TYPE payment_method  AS ENUM ('bank_transfer','card','cash','cheque','online_gateway','other');
CREATE TYPE payment_status  AS ENUM ('pending','partially_paid','paid','refunded','failed');
CREATE TYPE project_status  AS ENUM ('planned','funded','in_progress','completed','cancelled');
CREATE TYPE receipt_status  AS ENUM ('issued','emailed','voided');
CREATE TYPE image_stage     AS ENUM ('before','during','after');

CREATE DOMAIN money_amount AS numeric(14,2) CHECK (VALUE >= 0);
CREATE DOMAIN currency_code AS char(3) CHECK (VALUE ~ '^[A-Z]{3}$');

-- ---------- Shared trigger: updated_at -------------------------------
CREATE FUNCTION touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;

-- ---------- Users & sessions ----------------------------------------
CREATE TABLE users (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email           citext      NOT NULL UNIQUE,
  full_name       text        NOT NULL CHECK (length(full_name) BETWEEN 2 AND 120),
  password_hash   text        NOT NULL,             -- argon2id encoded string
  role            user_role   NOT NULL DEFAULT 'viewer',
  totp_secret_enc bytea,                             -- AES-256-GCM, key held in KMS
  is_active       boolean     NOT NULL DEFAULT true,
  failed_logins   smallint    NOT NULL DEFAULT 0,
  locked_until    timestamptz,
  last_login_at   timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE refresh_sessions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash    bytea NOT NULL UNIQUE,               -- sha256 of opaque token
  family_id     uuid NOT NULL,                       -- rotation family (reuse detection)
  user_agent    text,
  ip_address    inet,
  expires_at    timestamptz NOT NULL,
  revoked_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_sessions_user_idx   ON refresh_sessions (user_id) WHERE revoked_at IS NULL;
CREATE INDEX refresh_sessions_family_idx ON refresh_sessions (family_id);

-- ---------- Donors ---------------------------------------------------
CREATE TABLE donors (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  donor_code    text NOT NULL UNIQUE,                -- e.g. DN-000123 (human readable)
  full_name     text NOT NULL CHECK (length(full_name) BETWEEN 2 AND 160),
  email         citext,
  phone         text CHECK (phone ~ '^\+?[0-9 ()-]{7,20}$'),
  city          text,
  country       char(2),                             -- ISO-3166 alpha-2
  notes         text,
  created_by    uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz                          -- soft delete keeps history intact
);
CREATE UNIQUE INDEX donors_email_uq   ON donors (email) WHERE email IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX donors_name_trgm_idx     ON donors USING gin (full_name gin_trgm_ops);
CREATE INDEX donors_country_city_idx  ON donors (country, city) WHERE deleted_at IS NULL;

-- ---------- Campaigns ------------------------------------------------
CREATE TABLE campaigns (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL UNIQUE,
  description   text,
  target_amount money_amount,
  currency      currency_code NOT NULL DEFAULT 'PKR',
  starts_on     date,
  ends_on       date,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on >= starts_on)
);

-- ---------- Donations ------------------------------------------------
CREATE TABLE donations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  donor_id        uuid NOT NULL REFERENCES donors(id) ON DELETE RESTRICT,
  campaign_id     uuid REFERENCES campaigns(id) ON DELETE SET NULL,
  donation_date   date NOT NULL,
  amount          money_amount NOT NULL CHECK (amount > 0),
  currency        currency_code NOT NULL DEFAULT 'PKR',
  amount_paid     money_amount NOT NULL DEFAULT 0,   -- maintained by trigger
  status          payment_status NOT NULL DEFAULT 'pending',
  purpose         text,
  idempotency_key uuid UNIQUE,                       -- stops double submission
  created_by      uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (amount_paid <= amount)
);
CREATE INDEX donations_donor_idx       ON donations (donor_id, donation_date DESC);
CREATE INDEX donations_campaign_idx    ON donations (campaign_id) WHERE campaign_id IS NOT NULL;
CREATE INDEX donations_outstanding_idx ON donations (donation_date) WHERE status IN ('pending','partially_paid');

-- ---------- Payments -------------------------------------------------
CREATE TABLE payments (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  donation_id       uuid NOT NULL REFERENCES donations(id) ON DELETE RESTRICT,
  method            payment_method NOT NULL,
  amount            money_amount NOT NULL CHECK (amount > 0),
  payment_date      date NOT NULL,
  transaction_ref   text,
  is_reversed       boolean NOT NULL DEFAULT false,
  recorded_by       uuid REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX payments_txref_uq ON payments (method, transaction_ref) WHERE transaction_ref IS NOT NULL;
CREATE INDEX payments_donation_idx    ON payments (donation_id);

-- ---------- Projects & beneficiaries --------------------------------
CREATE TABLE projects (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_code     text NOT NULL UNIQUE,             -- e.g. HP-2026-0042
  project_type     text NOT NULL,                    -- water pump, solar, shelter ...
  title            text NOT NULL,
  representative   text,
  deployment_area  text,
  address          text,
  maps_url         text CHECK (maps_url IS NULL OR maps_url ~ '^https://'),
  latitude         numeric(9,6) CHECK (latitude  BETWEEN -90  AND 90),
  longitude        numeric(9,6) CHECK (longitude BETWEEN -180 AND 180),
  estimated_cost   money_amount,
  currency         currency_code NOT NULL DEFAULT 'PKR',
  status           project_status NOT NULL DEFAULT 'planned',
  progress_pct     smallint NOT NULL DEFAULT 0 CHECK (progress_pct BETWEEN 0 AND 100),
  start_date       date,
  completion_date  date,
  created_by       uuid REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'completed' OR completion_date IS NOT NULL)
);
CREATE INDEX projects_status_idx ON projects (status, completion_date DESC);
CREATE INDEX projects_area_idx   ON projects (deployment_area);

CREATE TABLE beneficiaries (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id       uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  head_of_family   text,
  family_count     integer NOT NULL DEFAULT 1 CHECK (family_count > 0),
  people_count     integer CHECK (people_count > 0),
  contact_enc      bytea,                            -- PII encrypted at app layer
  notes            text,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX beneficiaries_project_idx ON beneficiaries (project_id);

-- ---------- Donation -> Project allocation --------------------------
CREATE TABLE donation_allocations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  donation_id   uuid NOT NULL REFERENCES donations(id) ON DELETE RESTRICT,
  project_id    uuid NOT NULL REFERENCES projects(id)  ON DELETE RESTRICT,
  amount        money_amount NOT NULL CHECK (amount > 0),
  allocated_by  uuid REFERENCES users(id),
  allocated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (donation_id, project_id)
);
CREATE INDEX allocations_project_idx ON donation_allocations (project_id);

-- ---------- Receipts -------------------------------------------------
CREATE TABLE receipt_counters (
  fiscal_year  smallint PRIMARY KEY,
  last_value   integer NOT NULL DEFAULT 0
);

CREATE TABLE receipts (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_no     text NOT NULL UNIQUE,               -- RCPT-2026-000184 (gap-free)
  donation_id    uuid NOT NULL REFERENCES donations(id) ON DELETE RESTRICT,
  issued_on      date NOT NULL DEFAULT current_date,
  amount         money_amount NOT NULL,
  currency       currency_code NOT NULL,
  status         receipt_status NOT NULL DEFAULT 'issued',
  storage_key    text NOT NULL,                      -- object-storage key of the PDF
  sha256         bytea NOT NULL,                     -- tamper evidence
  voided_reason  text,
  issued_by      uuid REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'voided' OR voided_reason IS NOT NULL)
);
CREATE UNIQUE INDEX receipts_one_active_per_donation ON receipts (donation_id) WHERE status <> 'voided';

-- ---------- Completion reports & images ----------------------------
CREATE TABLE completion_reports (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id       uuid NOT NULL UNIQUE REFERENCES projects(id) ON DELETE RESTRICT,
  report_no        text NOT NULL UNIQUE,
  summary          text,
  families_served  integer NOT NULL CHECK (families_served >= 0),
  storage_key      text,
  sha256           bytea,
  generated_by     uuid REFERENCES users(id),
  generated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE project_images (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  stage         image_stage NOT NULL,
  storage_key   text NOT NULL UNIQUE,
  mime_type     text NOT NULL CHECK (mime_type IN ('image/jpeg','image/png','image/webp')),
  bytes         integer NOT NULL CHECK (bytes BETWEEN 1 AND 10485760),
  width_px      integer,
  height_px     integer,
  caption       text,
  sort_order    smallint NOT NULL DEFAULT 0,
  uploaded_by   uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX project_images_project_idx ON project_images (project_id, stage, sort_order);

-- ---------- Audit log (append-only) --------------------------------
CREATE TABLE audit_log (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at  timestamptz NOT NULL DEFAULT now(),
  actor_id     uuid,
  action       text NOT NULL,                        -- INSERT / UPDATE / DELETE / LOGIN ...
  table_name   text,
  record_id    uuid,
  old_data     jsonb,
  new_data     jsonb,
  ip_address   inet
);
CREATE INDEX audit_log_time_brin ON audit_log USING brin (occurred_at);
CREATE INDEX audit_log_record_idx ON audit_log (table_name, record_id);

-- =====================================================================
-- Business-rule triggers
-- =====================================================================

-- 1) Keep donations.amount_paid + status in sync with payments
CREATE FUNCTION sync_donation_paid() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_id uuid := COALESCE(NEW.donation_id, OLD.donation_id);
        v_paid numeric(14,2); v_amount numeric(14,2);
BEGIN
  SELECT amount INTO v_amount FROM donations WHERE id = v_id FOR UPDATE;
  SELECT COALESCE(sum(amount),0) INTO v_paid
    FROM payments WHERE donation_id = v_id AND NOT is_reversed;
  IF v_paid > v_amount THEN
    RAISE EXCEPTION 'Payments (%) exceed donation amount (%)', v_paid, v_amount
      USING ERRCODE = 'check_violation';
  END IF;
  UPDATE donations
     SET amount_paid = v_paid,
         status = CASE WHEN v_paid = 0 THEN 'pending'
                       WHEN v_paid < v_amount THEN 'partially_paid'
                       ELSE 'paid' END::payment_status
   WHERE id = v_id;
  RETURN NULL;
END $$;
CREATE TRIGGER payments_sync AFTER INSERT OR UPDATE OR DELETE ON payments
  FOR EACH ROW EXECUTE FUNCTION sync_donation_paid();

-- 2) Allocations may never exceed the donation amount
CREATE FUNCTION check_allocation_total() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_total numeric(14,2); v_amount numeric(14,2);
BEGIN
  SELECT amount INTO v_amount FROM donations WHERE id = NEW.donation_id FOR UPDATE;
  SELECT COALESCE(sum(amount),0) INTO v_total
    FROM donation_allocations WHERE donation_id = NEW.donation_id;
  IF v_total > v_amount THEN
    RAISE EXCEPTION 'Allocated % exceeds donation amount %', v_total, v_amount
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER allocations_guard AFTER INSERT OR UPDATE ON donation_allocations
  FOR EACH ROW EXECUTE FUNCTION check_allocation_total();

-- 3) Gap-free, concurrency-safe receipt numbers
CREATE FUNCTION next_receipt_no(p_date date DEFAULT current_date)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_year smallint := extract(year FROM p_date); v_n integer;
BEGIN
  INSERT INTO receipt_counters AS c (fiscal_year, last_value) VALUES (v_year, 1)
  ON CONFLICT (fiscal_year) DO UPDATE SET last_value = c.last_value + 1
  RETURNING last_value INTO v_n;
  RETURN format('RCPT-%s-%s', v_year, lpad(v_n::text, 6, '0'));
END $$;

-- 4) Generic audit trigger
CREATE FUNCTION audit_row() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = app, public AS $$
BEGIN
  INSERT INTO audit_log (actor_id, action, table_name, record_id, old_data, new_data, ip_address)
  VALUES (NULLIF(current_setting('app.user_id', true), '')::uuid,
          TG_OP, TG_TABLE_NAME,
          COALESCE(NEW.id, OLD.id),
          CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) - 'password_hash' END,
          CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) - 'password_hash' END,
          NULLIF(current_setting('app.client_ip', true), '')::inet);
  RETURN NULL;
END $$;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['users','donors','donations','payments','projects',
                           'donation_allocations','receipts','completion_reports'] LOOP
    EXECUTE format('CREATE TRIGGER %I_audit AFTER INSERT OR UPDATE OR DELETE ON %I
                    FOR EACH ROW EXECUTE FUNCTION audit_row()', t, t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['users','donors','campaigns','donations','projects'] LOOP
    EXECUTE format('CREATE TRIGGER %I_touch BEFORE UPDATE ON %I
                    FOR EACH ROW EXECUTE FUNCTION touch_updated_at()', t, t);
  END LOOP;
END $$;

-- =====================================================================
-- Reporting
-- =====================================================================
CREATE VIEW v_project_funding AS
SELECT p.id, p.project_code, p.title, p.status, p.estimated_cost,
       COALESCE(sum(a.amount),0)                         AS allocated,
       p.estimated_cost - COALESCE(sum(a.amount),0)      AS funding_gap,
       count(DISTINCT d.donor_id)                        AS donor_count
FROM projects p
LEFT JOIN donation_allocations a ON a.project_id = p.id
LEFT JOIN donations d            ON d.id = a.donation_id
GROUP BY p.id;

CREATE MATERIALIZED VIEW mv_dashboard_monthly AS
SELECT date_trunc('month', d.donation_date)::date AS month,
       d.currency,
       count(*)                AS donations,
       sum(d.amount)           AS pledged,
       sum(d.amount_paid)      AS collected,
       count(DISTINCT d.donor_id) AS donors
FROM donations d
GROUP BY 1, 2;
CREATE UNIQUE INDEX mv_dashboard_monthly_uq ON mv_dashboard_monthly (month, currency);
-- refreshed every 10 min by a worker:  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_dashboard_monthly;

-- =====================================================================
-- Least-privilege roles
-- =====================================================================
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hope_app') THEN
    CREATE ROLE hope_app LOGIN PASSWORD NULL;  -- password set from secrets manager
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hope_readonly') THEN
    CREATE ROLE hope_readonly NOLOGIN;
  END IF;
END $$;
GRANT USAGE ON SCHEMA app TO hope_app, hope_readonly;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA app TO hope_app;
GRANT DELETE ON refresh_sessions, project_images, beneficiaries TO hope_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA app TO hope_app;
GRANT SELECT ON ALL TABLES IN SCHEMA app TO hope_readonly;
REVOKE UPDATE, DELETE ON audit_log FROM hope_app;   -- audit log is append-only
