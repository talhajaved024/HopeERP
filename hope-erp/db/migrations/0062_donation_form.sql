-- Donation form for donors, and payment proofs (owner's decisions, 22 Dec 2026).
--  * Each staff member has one link to a public form. What comes in through it belongs to them. A new
--    link replaces the old one; a switched-off link, or one whose owner may no longer record donors
--    and donations, stops working (checked by the API at every request).
--  * A sent form is a submission: it waits until staff accept it (donor, donation and payment are then
--    recorded together) or reject it. Nothing reaches the donor or money tables before that.
--  * A payment proof is the donor's own slip or screenshot (image or PDF). It is not one of the club's
--    numbered receipts, and donors never see it in their portal. Staff can attach one too.
SET search_path = app, public;

CREATE TABLE donation_form_links (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users (id),
  token_hash  bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  token_enc   bytea NOT NULL,                          -- to show the owner their link again
  created_at  timestamptz NOT NULL DEFAULT now(),
  closed_at   timestamptz                              -- switched off or replaced
);
CREATE INDEX donation_form_links_user_idx ON donation_form_links (user_id);
CREATE UNIQUE INDEX donation_form_links_open_uq ON donation_form_links (user_id) WHERE closed_at IS NULL;
CREATE TRIGGER donation_form_links_audit AFTER INSERT OR UPDATE OR DELETE ON donation_form_links
  FOR EACH ROW EXECUTE FUNCTION audit_row();

CREATE TABLE donation_submissions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id            uuid NOT NULL REFERENCES donation_form_links (id),
  owner_id           uuid NOT NULL REFERENCES users (id),
  idempotency_key    uuid NOT NULL UNIQUE,
  request_hash       bytea NOT NULL CHECK (octet_length(request_hash) = 32),
  status             text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
  -- The donor's details as typed. No name when the number was already registered.
  full_name          text CHECK (length(full_name) BETWEEN 2 AND 160),
  gender             text CHECK (gender IN ('female', 'male')),
  phone_enc          bytea NOT NULL,
  phone_hash         bytea NOT NULL,
  email_enc          bytea,
  email_hash         bytea,
  city               text CHECK (length(city) <= 120),
  country            char(2) CHECK (country ~ '^[A-Z]{2}$'),
  -- The donation and its payment.
  amount             money_amount NOT NULL CHECK (amount > 0),
  currency           currency_code NOT NULL DEFAULT 'PKR',
  purpose            text CHECK (length(purpose) <= 500),
  beneficiary_name   text CHECK (length(beneficiary_name) <= 160),
  project_name_code  text REFERENCES project_names (code) ON UPDATE CASCADE,
  project_type_code  text REFERENCES project_types (code) ON UPDATE CASCADE,
  payment_mode       text NOT NULL CHECK (payment_mode IN ('full', 'installment')),
  payment_method     text NOT NULL REFERENCES payment_methods (code) ON UPDATE CASCADE,
  payment_amount     money_amount NOT NULL CHECK (payment_amount > 0),
  payment_date       date NOT NULL,
  transaction_ref    text CHECK (length(transaction_ref) <= 120),
  proof_key          text NOT NULL UNIQUE,
  proof_mime         text NOT NULL CHECK (proof_mime IN ('image/webp', 'application/pdf')),
  proof_bytes        integer NOT NULL CHECK (proof_bytes > 0),
  -- The decision.
  decided_by         uuid REFERENCES users (id),
  decided_at         timestamptz,
  decision_note      text CHECK (length(decision_note) <= 500),
  donation_id        uuid UNIQUE REFERENCES donations (id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (payment_amount <= amount),
  CHECK (project_type_code IS NULL OR project_name_code IS NOT NULL),
  CHECK ((status = 'pending') = (decided_at IS NULL)),
  CHECK ((status = 'accepted') = (donation_id IS NOT NULL))
);
CREATE INDEX donation_submissions_link_idx ON donation_submissions (link_id);
CREATE INDEX donation_submissions_owner_idx ON donation_submissions (owner_id, created_at DESC, id DESC);
CREATE INDEX donation_submissions_list_idx ON donation_submissions (status, created_at DESC, id DESC);
CREATE INDEX donation_submissions_phone_idx ON donation_submissions (phone_hash);
CREATE INDEX donation_submissions_decided_by_idx ON donation_submissions (decided_by);
CREATE INDEX donation_submissions_project_name_idx ON donation_submissions (project_name_code);
CREATE INDEX donation_submissions_project_type_idx ON donation_submissions (project_type_code);
CREATE INDEX donation_submissions_method_idx ON donation_submissions (payment_method);
CREATE TRIGGER donation_submissions_audit AFTER INSERT OR UPDATE OR DELETE ON donation_submissions
  FOR EACH ROW EXECUTE FUNCTION audit_row();

CREATE TABLE donation_proofs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  donation_id  uuid NOT NULL REFERENCES donations (id) ON DELETE RESTRICT,
  storage_key  text NOT NULL UNIQUE,
  mime_type    text NOT NULL CHECK (mime_type IN ('image/webp', 'application/pdf')),
  bytes        integer NOT NULL CHECK (bytes > 0),
  uploaded_by  uuid REFERENCES users (id),             -- NULL: the donor sent it with the form
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX donation_proofs_donation_idx ON donation_proofs (donation_id, created_at);
CREATE INDEX donation_proofs_uploaded_by_idx ON donation_proofs (uploaded_by);
CREATE TRIGGER donation_proofs_audit AFTER INSERT OR UPDATE OR DELETE ON donation_proofs
  FOR EACH ROW EXECUTE FUNCTION audit_row();

-- A wrong file can be removed from a donation (records:remove). Submissions and links are kept.
GRANT SELECT, INSERT, UPDATE ON donation_form_links, donation_submissions TO hope_app;
GRANT SELECT, INSERT, DELETE ON donation_proofs TO hope_app;

-- ---------- Notification: a form came in ------------------------------------
ALTER TABLE notifications DROP CONSTRAINT notifications_entity_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_entity_type_check
  CHECK (entity_type IN ('donor', 'donation', 'payment', 'project', 'import', 'anomaly', 'submission'));
INSERT INTO notification_kinds (code, label, tone, permission, sort_order) VALUES
  ('donation_submitted', 'Donation form received', 'warning', 'donations:write', 8);
-- Every role that records donations: staff who see only their own records hear only about their own link.
INSERT INTO role_notification_kinds (role_code, kind_code)
SELECT DISTINCT role_code, 'donation_submitted' FROM role_permissions WHERE permission = 'donations:write';

-- ---------- Labels ----------------------------------------------------------
ALTER TABLE status_labels DROP CONSTRAINT status_labels_kind_check;
ALTER TABLE status_labels ADD CONSTRAINT status_labels_kind_check CHECK (kind IN (
  'payment_status', 'project_status', 'receipt_status', 'image_stage', 'import_status', 'activity',
  'audit_table', 'audit_action', 'timeline_event', 'security_event', 'anomaly_kind', 'anomaly_severity',
  'gender', 'payment_mode', 'data_scope', 'portal_access', 'donor_link_status', 'donor_journey_step',
  'submission_status'));
INSERT INTO status_labels (kind, code, label, tone, sort_order) VALUES
  ('submission_status', 'pending', 'Waiting for a check', 'warning', 0),
  ('submission_status', 'accepted', 'Accepted', 'success', 1),
  ('submission_status', 'rejected', 'Rejected', 'danger', 2),
  ('audit_table', 'donation_submissions', 'Donor submissions', 'neutral', 17),
  ('audit_table', 'donation_form_links', 'Donation form links', 'neutral', 18),
  ('audit_table', 'donation_proofs', 'Payment proofs', 'neutral', 19);
