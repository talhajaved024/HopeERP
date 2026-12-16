-- Donor identity: linking donor accounts to donor records by phone, and portal access given by
-- staff (owner's decisions, 16 Dec 2026).
--
--   donor_accounts          may now exist without an email address: an account set up from a
--                           Donor ID and a one-time code given by staff signs in with the Donor ID.
--   donor_access_codes      the one-time setup codes staff give a donor (7 days, 5 tries, single use).
--   donor_link_requests     a signed-up donor typed a phone number that is on a staff-added record:
--                           staff confirm or reject before the account sees that record's history.
--   project_status_history  every status a project has had and when, so a donor can follow a
--                           donation from the gift to the finished project.
--   data_backfills          marks one-off data steps as done (used by 0047 for the phone hashes).
--
-- Phone numbers become unique among active donors in 0047–0049, after
-- `npm run db:rehash-donor-phones` has re-indexed them in one canonical form.
SET search_path = app, public;

-- ---------- Donor accounts without an email -----------------------------
ALTER TABLE donor_accounts
  ALTER COLUMN email_enc DROP NOT NULL,
  ALTER COLUMN email_hash DROP NOT NULL,
  ALTER COLUMN mailbox_hash DROP NOT NULL,
  -- When the account was set up with a staff code (the Donor ID is then its sign-in name).
  ADD COLUMN activated_by_code_at timestamptz;

-- 0030's "a linked account is always a verified one" becomes: linked accounts were proven either
-- by their email address or by a code staff gave to the donor.
DO $$
DECLARE c text;
BEGIN
  SELECT conname INTO c FROM pg_constraint
  WHERE conrelid = 'app.donor_accounts'::regclass AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%donor_id IS NULL%email_verified_at IS NOT NULL%';
  IF c IS NULL THEN
    RAISE EXCEPTION 'donor_accounts: the linked-means-verified check from 0030 was not found';
  END IF;
  EXECUTE format('ALTER TABLE app.donor_accounts DROP CONSTRAINT %I', c);
END $$;

ALTER TABLE donor_accounts
  ADD CONSTRAINT donor_accounts_linked_proven
    CHECK (donor_id IS NULL OR email_verified_at IS NOT NULL OR activated_by_code_at IS NOT NULL),
  -- The three email columns are set together, or not at all.
  ADD CONSTRAINT donor_accounts_email_columns
    CHECK ((email_enc IS NULL) = (email_hash IS NULL) AND (email_hash IS NULL) = (mailbox_hash IS NULL)),
  -- An account without an email is one set up by a staff code, and is always linked.
  ADD CONSTRAINT donor_accounts_has_identity
    CHECK (email_enc IS NOT NULL OR (donor_id IS NOT NULL AND activated_by_code_at IS NOT NULL));

-- ---------- Setup codes given by staff ------------------------------------
CREATE TABLE donor_access_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  donor_id    uuid NOT NULL REFERENCES donors (id) ON DELETE RESTRICT,
  -- Keyed HMAC of the code: the code itself is shown once, to the staff member who issued it.
  code_hash   bytea NOT NULL CHECK (octet_length(code_hash) = 32),
  expires_at  timestamptz NOT NULL,
  attempts    smallint NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  used_at     timestamptz,
  revoked_at  timestamptz,
  created_by  uuid NOT NULL REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);
-- One live code per donor: issuing a new one revokes the previous one.
CREATE UNIQUE INDEX donor_access_codes_live_uq ON donor_access_codes (donor_id)
  WHERE used_at IS NULL AND revoked_at IS NULL;
CREATE INDEX donor_access_codes_donor_idx ON donor_access_codes (donor_id, created_at DESC);
CREATE INDEX donor_access_codes_created_by_idx ON donor_access_codes (created_by);
-- No row trigger: the API writes named audit entries on the donor (DONOR_ACCESS_CODE_*), so the
-- code's hash never reaches the audit log.
GRANT SELECT, INSERT, UPDATE ON donor_access_codes TO hope_app;

-- ---------- Link requests: a phone number that matched a staff-added record ------
CREATE TABLE donor_link_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    uuid NOT NULL REFERENCES donor_accounts (id) ON DELETE CASCADE,
  donor_id      uuid NOT NULL REFERENCES donors (id) ON DELETE RESTRICT,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected', 'cancelled')),
  -- The name on the account when it asked (from Google or the registration form).
  requested_name text NOT NULL CHECK (length(requested_name) BETWEEN 2 AND 160),
  decided_by    uuid REFERENCES users (id),
  decided_at    timestamptz,
  decision_note text CHECK (length(decision_note) <= 500),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'pending') = (decided_at IS NULL))
);
-- An account waits on one record at a time.
CREATE UNIQUE INDEX donor_link_requests_pending_uq ON donor_link_requests (account_id) WHERE status = 'pending';
CREATE INDEX donor_link_requests_account_idx ON donor_link_requests (account_id, created_at DESC);
CREATE INDEX donor_link_requests_donor_idx ON donor_link_requests (donor_id, created_at DESC);
CREATE INDEX donor_link_requests_decided_by_idx ON donor_link_requests (decided_by);
CREATE INDEX donor_link_requests_list_idx ON donor_link_requests (created_at DESC, id DESC) WHERE status = 'pending';
CREATE TRIGGER donor_link_requests_touch BEFORE UPDATE ON donor_link_requests
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER donor_link_requests_audit AFTER INSERT OR UPDATE OR DELETE ON donor_link_requests
  FOR EACH ROW EXECUTE FUNCTION audit_row();
GRANT SELECT, INSERT, UPDATE ON donor_link_requests TO hope_app;

-- ---------- Project status history ----------------------------------------
CREATE TABLE project_status_history (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id  uuid NOT NULL REFERENCES projects (id) ON DELETE RESTRICT,
  status      project_status NOT NULL,
  changed_at  timestamptz NOT NULL DEFAULT now(),
  changed_by  uuid REFERENCES users (id)
);
CREATE INDEX project_status_history_project_idx ON project_status_history (project_id, changed_at);
CREATE INDEX project_status_history_changed_by_idx ON project_status_history (changed_by);

-- Written by the database, never by the API: the history cannot be edited or made up.
CREATE FUNCTION record_project_status() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = app, public AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO project_status_history (project_id, status, changed_by)
    VALUES (NEW.id, NEW.status, NULLIF(current_setting('app.user_id', true), '')::uuid);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER projects_status_history AFTER INSERT OR UPDATE OF status ON projects
  FOR EACH ROW EXECUTE FUNCTION record_project_status();

-- Back-fill from the audit log: the status at creation and every change since.
INSERT INTO project_status_history (project_id, status, changed_at, changed_by)
SELECT a.record_id, (a.new_data ->> 'status')::project_status, a.occurred_at, a.actor_id
FROM audit_log a
JOIN projects p ON p.id = a.record_id
WHERE a.table_name = 'projects'
  AND a.new_data ? 'status'
  AND (a.old_data IS NULL OR a.old_data ->> 'status' IS DISTINCT FROM a.new_data ->> 'status')
ORDER BY a.occurred_at, a.id;
-- A project with no audit history at all keeps its current status from its creation time.
INSERT INTO project_status_history (project_id, status, changed_at, changed_by)
SELECT p.id, p.status, p.created_at, p.created_by
FROM projects p
WHERE NOT EXISTS (SELECT 1 FROM project_status_history h WHERE h.project_id = p.id);

GRANT SELECT ON project_status_history TO hope_app;
GRANT SELECT ON project_status_history, donor_link_requests TO hope_readonly;

-- ---------- Completion reports: a version for donors ----------------------
-- The staff report names every funding donor. Donors download a copy without those names.
ALTER TABLE completion_reports
  ADD COLUMN donor_storage_key text,
  ADD COLUMN donor_sha256 bytea;

-- ---------- One-off data steps --------------------------------------------
CREATE TABLE data_backfills (
  name         text PRIMARY KEY,
  completed_at timestamptz NOT NULL DEFAULT now()
);
-- The re-index scripts run as hope_app and record that they finished.
GRANT SELECT, INSERT ON data_backfills TO hope_app;

-- ---------- Notification: a donor account asks for a staff-added record ------
INSERT INTO notification_kinds (code, label, tone, permission, sort_order) VALUES
  ('donor_link_request', 'Donor asks to be linked to a record', 'warning', 'donors:write', 7);
INSERT INTO role_notification_kinds (role_code, kind_code)
SELECT r.code, 'donor_link_request' FROM roles r WHERE r.is_super OR r.code = 'admin';

-- ---------- Labels ----------------------------------------------------------
ALTER TABLE status_labels DROP CONSTRAINT status_labels_kind_check;
ALTER TABLE status_labels ADD CONSTRAINT status_labels_kind_check CHECK (kind IN (
  'payment_status', 'project_status', 'receipt_status', 'image_stage', 'import_status', 'activity',
  'audit_table', 'audit_action', 'timeline_event', 'security_event', 'anomaly_kind', 'anomaly_severity',
  'gender', 'payment_mode', 'data_scope', 'portal_access', 'donor_link_status', 'donor_journey_step'));

INSERT INTO status_labels (kind, code, label, tone, sort_order) VALUES
  -- A donor record's portal access, as staff see it on the donor's page.
  ('portal_access', 'none', 'No portal account', 'neutral', 0),
  ('portal_access', 'code_issued', 'Setup code given', 'info', 1),
  ('portal_access', 'pending', 'Waiting for confirmation', 'warning', 2),
  ('portal_access', 'active', 'Portal account active', 'success', 3),
  ('portal_access', 'inactive', 'Portal account switched off', 'danger', 4),
  ('donor_link_status', 'pending', 'Waiting for confirmation', 'warning', 0),
  ('donor_link_status', 'confirmed', 'Confirmed', 'success', 1),
  ('donor_link_status', 'rejected', 'Rejected', 'danger', 2),
  ('donor_link_status', 'cancelled', 'Cancelled', 'neutral', 3),
  -- The steps a donor sees on each donation (served to donors with the donation).
  ('donor_journey_step', 'recorded', 'Donation received', 'primary', 0),
  ('donor_journey_step', 'paid', 'Payment received', 'success', 1),
  ('donor_journey_step', 'allocated', 'Assigned to a project', 'info', 2),
  ('donor_journey_step', 'in_progress', 'Work under way', 'info', 3),
  ('donor_journey_step', 'completed', 'Project completed', 'success', 4),
  ('audit_table', 'donor_link_requests', 'Donor link requests', 'neutral', 14),
  ('audit_action', 'donor_access_code_issued', 'Portal setup code given', 'info', 66),
  ('audit_action', 'donor_access_code_revoked', 'Portal setup code cancelled', 'neutral', 67),
  ('audit_action', 'donor_setup_completed', 'Donor set up portal account', 'success', 68),
  ('audit_action', 'donor_setup_failed', 'Wrong portal setup code', 'warning', 69),
  ('audit_action', 'donor_phone_added', 'Donor added phone number', 'info', 70),
  ('audit_action', 'donor_link_requested', 'Donor asked to be linked', 'warning', 71),
  ('audit_action', 'donor_link_confirmed', 'Donor link confirmed', 'success', 72),
  ('audit_action', 'donor_link_rejected', 'Donor link rejected', 'danger', 73),
  ('audit_action', 'donor_link_cancelled', 'Donor link request cancelled', 'neutral', 74),
  ('audit_action', 'donor_phones_rehashed', 'Donor phone numbers re-indexed', 'neutral', 75);
