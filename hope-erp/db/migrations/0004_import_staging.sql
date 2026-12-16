-- =====================================================================
-- HOPE Club ERP  |  migration 0004_import_staging
--   Spreadsheet import (docs/03-database.md §9):
--   * schema `staging`: uploaded CSV rows are held as raw text, analysed (normalised, checked,
--     de-duplicated) and only then committed into `app` in one transaction;
--   * audit rows written during an import are tagged: when the transaction-local setting
--     `app.audit_action` is set (the import sets it to 'IMPORT'), the row trigger records that
--     instead of INSERT / UPDATE / DELETE.
-- =====================================================================
CREATE SCHEMA IF NOT EXISTS staging;
REVOKE ALL ON SCHEMA staging FROM PUBLIC;

CREATE TABLE staging.import_batches (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  filename      text NOT NULL,
  status        text NOT NULL DEFAULT 'uploaded'
                CHECK (status IN ('uploaded','analysing','ready','committing','committed','failed')),
  row_count     integer NOT NULL DEFAULT 0,
  report        jsonb,                               -- dry-run report shown in the portal
  result        jsonb,                               -- what the commit wrote
  error         text,
  uploaded_by   uuid REFERENCES app.users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  committed_at  timestamptz
);
CREATE INDEX import_batches_created_idx ON staging.import_batches (created_at DESC);

CREATE TABLE staging.import_rows (
  batch_id         uuid NOT NULL REFERENCES staging.import_batches(id) ON DELETE CASCADE,
  row_no           integer NOT NULL,                 -- line in the spreadsheet (header = 1)
  -- raw cells, exactly as uploaded: all text
  donor_name       text,
  email            text,
  phone            text,
  city             text,
  country          text,
  donation_date    text,
  amount           text,
  currency         text,
  purpose          text,
  payment_method   text,
  payment_amount   text,
  payment_date     text,
  transaction_ref  text,
  -- analysis
  status           text CHECK (status IN ('ok','rejected')),
  reason           text,                             -- why a row was rejected
  donor_key        text,                             -- rows with the same key are one donor
  donor_action     text CHECK (donor_action IN ('create','merge','review')),
  matched_donor_id uuid,
  normalized       jsonb,                            -- cleaned values that will be written
  PRIMARY KEY (batch_id, row_no)
);

GRANT USAGE ON SCHEMA staging TO hope_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON staging.import_batches, staging.import_rows TO hope_app;

-- ---------- Audit tag ------------------------------------------------
-- Same function as in 0001, with one addition: an optional action label for the transaction.
CREATE OR REPLACE FUNCTION app.audit_row() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = app, public AS $$
BEGIN
  INSERT INTO audit_log (actor_id, action, table_name, record_id, old_data, new_data, ip_address)
  VALUES (NULLIF(current_setting('app.user_id', true), '')::uuid,
          COALESCE(NULLIF(current_setting('app.audit_action', true), ''), TG_OP),
          TG_TABLE_NAME,
          COALESCE(NEW.id, OLD.id),
          CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) - 'password_hash' END,
          CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) - 'password_hash' END,
          NULLIF(current_setting('app.client_ip', true), '')::inet);
  RETURN NULL;
END $$;
