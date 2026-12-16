-- Lookups managed by administrators (Admin → Lookups), and the donation fields of the club's
-- tracking sheet ("WhatsApp_Numbers_Updated_23_Nov_2026.xlsx", Sheet1), so the donation form
-- records what the sheet records. Owner's decisions, 29 Nov 2026.
--
--   project_names     approved project names: the project form picks its title from this list
--   project_types     project types: the project form picks its type from this list
--   donation_sources  where a donation came from (WhatsApp, website, Instagram…)
--   payment_methods   "Paid Via": now also the receiving account's bank details
--
-- The three new lists share one shape. `code` is a stable short name made from the first label
-- (what rows refer to); `label` is the wording shown and can be changed. Entries are switched off,
-- never deleted, so history keeps its meaning.
SET search_path = app, public;

CREATE TABLE project_names (
  code       text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  label      text NOT NULL CHECK (length(label) BETWEEN 2 AND 200),
  sort_order smallint NOT NULL DEFAULT 0,
  is_active  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX project_names_label_uq ON project_names (lower(label));

CREATE TABLE project_types (
  code       text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  label      text NOT NULL CHECK (length(label) BETWEEN 2 AND 80),
  sort_order smallint NOT NULL DEFAULT 0,
  is_active  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX project_types_label_uq ON project_types (lower(label));

CREATE TABLE donation_sources (
  code       text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  label      text NOT NULL CHECK (length(label) BETWEEN 2 AND 60),
  sort_order smallint NOT NULL DEFAULT 0,
  is_active  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX donation_sources_label_uq ON donation_sources (lower(label));

CREATE TRIGGER project_names_touch BEFORE UPDATE ON project_names FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER project_types_touch BEFORE UPDATE ON project_types FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER donation_sources_touch BEFORE UPDATE ON donation_sources FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- Paid Via: the account money is received in. Bank details are shown to staff and can be given
-- to donors; they are the club's own account details, not a donor's.
ALTER TABLE payment_methods
  ADD COLUMN bank_name      text CHECK (length(bank_name) <= 120),
  ADD COLUMN account_title  text CHECK (length(account_title) <= 160),
  ADD COLUMN account_number text CHECK (length(account_number) <= 60),
  ADD COLUMN details        text CHECK (length(details) <= 500);
CREATE UNIQUE INDEX payment_methods_label_uq ON payment_methods (lower(label));

-- The values in the sheet. Administrators add to, rename and switch off these in the portal.
INSERT INTO project_names (code, label, sort_order) VALUES
  ('water', 'Water', 0), ('gaza', 'Gaza', 1), ('itaam', 'Itaam', 2), ('general', 'General', 3), ('raashan', 'Raashan', 4);
INSERT INTO project_types (code, label, sort_order) VALUES ('water_bottles', 'Water Bottles', 0);
INSERT INTO donation_sources (code, label, sort_order) VALUES
  ('whatsapp_direct', 'WhatsApp - Direct', 0),
  ('whatsapp_instagram', 'WhatsApp - Instagram', 1),
  ('whatsapp_facebook', 'WhatsApp - Facebook', 2),
  ('web_direct', 'Website - Direct', 3),
  ('web_instagram', 'Website - Instagram', 4),
  ('web_facebook', 'Website - Facebook', 5),
  ('regular_donor', 'Regular donor', 6);
INSERT INTO payment_methods (code, label, sort_order, bank_name) VALUES
  ('hc_ubl', 'HC UBL', 10, 'United Bank Limited'),
  ('jazzcash', 'JazzCash', 11, NULL),
  ('easypaisa', 'Easypaisa', 12, NULL);

-- ---------- Donations: the sheet's columns ------------------------------
-- Record No continues the sheet's numbering: its last row is 14476.
CREATE SEQUENCE donation_record_no_seq AS bigint START WITH 14477;

ALTER TABLE donations
  -- Existing donations take the next numbers; new ones get theirs as they are saved.
  ADD COLUMN record_no        bigint NOT NULL DEFAULT nextval('donation_record_no_seq'),
  ADD COLUMN beneficiary_name text CHECK (length(beneficiary_name) <= 160),
  ADD COLUMN notes            text CHECK (length(notes) <= 1000),
  -- What was agreed when the donation was recorded; the paid / outstanding figures stay derived.
  ADD COLUMN payment_mode     text CHECK (payment_mode IN ('full', 'installment')),
  ADD COLUMN source_code      text REFERENCES donation_sources (code) ON UPDATE CASCADE,
  -- The sheet's unnamed code column (DN-02, WD-01…): free text, no meaning enforced.
  ADD COLUMN reference_code   text CHECK (length(reference_code) <= 40),
  -- The HOPE Club phone number the donation came in through.
  ADD COLUMN received_via     text CHECK (length(received_via) <= 40);
ALTER SEQUENCE donation_record_no_seq OWNED BY donations.record_no;

ALTER TABLE donors ADD COLUMN gender text CHECK (gender IN ('female', 'male'));

-- Wording for the two new fixed lists (served by GET /v1/lookups like every other label).
ALTER TABLE status_labels DROP CONSTRAINT status_labels_kind_check;
ALTER TABLE status_labels ADD CONSTRAINT status_labels_kind_check CHECK (kind IN (
  'payment_status', 'project_status', 'receipt_status', 'image_stage', 'import_status', 'activity',
  'audit_table', 'audit_action', 'timeline_event', 'security_event', 'anomaly_kind', 'anomaly_severity',
  'gender', 'payment_mode'));
INSERT INTO status_labels (kind, code, label, tone, sort_order) VALUES
  ('gender', 'female', 'Female', 'neutral', 0),
  ('gender', 'male', 'Male', 'neutral', 1),
  ('payment_mode', 'full', 'Full payment', 'success', 0),
  ('payment_mode', 'installment', 'Installment', 'warning', 1),
  ('audit_action', 'lookup_added', 'Lookup entry added', 'info', 62),
  ('audit_action', 'lookup_changed', 'Lookup entry changed', 'info', 63);

-- Read by every signed-in user (GET /v1/lookups); written through Admin → Lookups.
GRANT SELECT, INSERT, UPDATE ON project_names, project_types, donation_sources TO hope_app;
GRANT INSERT, UPDATE ON payment_methods TO hope_app;
GRANT USAGE ON SEQUENCE donation_record_no_seq TO hope_app;
GRANT SELECT ON project_names, project_types, donation_sources TO hope_readonly;
