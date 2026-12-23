-- Vendors sign in, send photos, videos and families; Manager Operations reviews (owner's decisions, 23 Dec 2026).
--  * A vendor signs in with the Vendor ID and a password. A manager gives a one-time code (7 days, 5 tries), with
--    which the vendor chooses the password. A forgotten password means a new code.
--  * What a vendor sends, and what staff upload, waits in `project_uploads`. Only `media:review` (super admin, Manager
--    Operations, Assistant Manager) approves it. Approving copies it into `project_images` or `project_videos`, the
--    tables that staff, donors and completion reports read: nothing unapproved is ever in them.
--  * Families a vendor adds wait in `family_submissions` in the same way, and become `beneficiaries` when approved.
SET search_path = app, public;

-- ---------- Vendor accounts ---------------------------------------------------
CREATE TABLE vendor_accounts (
  vendor_id      uuid PRIMARY KEY REFERENCES vendors (id),
  password_hash  text NOT NULL,                        -- argon2id
  is_active      boolean NOT NULL DEFAULT true,        -- false: a manager took the access away
  failed_logins  smallint NOT NULL DEFAULT 0,
  locked_until   timestamptz,
  last_login_at  timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE vendor_sessions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id   uuid NOT NULL REFERENCES vendor_accounts (vendor_id) ON DELETE CASCADE,
  family_id   uuid NOT NULL,
  token_hash  bytea NOT NULL UNIQUE,                   -- sha256 of the opaque token
  user_agent  text,
  ip_address  inet,
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX vendor_sessions_vendor_idx ON vendor_sessions (vendor_id);
CREATE INDEX vendor_sessions_family_idx ON vendor_sessions (family_id);

CREATE TABLE vendor_access_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id   uuid NOT NULL REFERENCES vendors (id),
  code_hash   bytea NOT NULL CHECK (octet_length(code_hash) = 32),  -- keyed; the code is shown once
  expires_at  timestamptz NOT NULL,
  attempts    smallint NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  used_at     timestamptz,
  revoked_at  timestamptz,
  created_by  uuid NOT NULL REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);
CREATE INDEX vendor_access_codes_created_by_idx ON vendor_access_codes (created_by);
CREATE INDEX vendor_access_codes_vendor_idx ON vendor_access_codes (vendor_id);
CREATE UNIQUE INDEX vendor_access_codes_live_uq ON vendor_access_codes (vendor_id) WHERE used_at IS NULL AND revoked_at IS NULL;

-- ---------- Project videos (approved) ------------------------------------------
CREATE TABLE project_videos (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id        uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  stage             image_stage NOT NULL,
  storage_key       text NOT NULL UNIQUE,              -- MP4 (H.264), converted by the worker
  poster_key        text NOT NULL,                     -- WebP still
  bytes             bigint NOT NULL CHECK (bytes > 0),
  width_px          integer,
  height_px         integer,
  duration_seconds  integer NOT NULL CHECK (duration_seconds >= 0),
  caption           text CHECK (length(caption) <= 500),
  sort_order        smallint NOT NULL DEFAULT 0,
  uploaded_by       uuid REFERENCES users (id),        -- NULL: a vendor
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX project_videos_project_idx ON project_videos (project_id, stage, sort_order);
CREATE INDEX project_videos_uploaded_by_idx ON project_videos (uploaded_by);
CREATE TRIGGER project_videos_audit AFTER INSERT OR UPDATE OR DELETE ON project_videos
  FOR EACH ROW EXECUTE FUNCTION audit_row();

-- ---------- Uploads waiting for review ------------------------------------------
-- `id` becomes the id of the project photo or video. Files are private; only signed links show them.
CREATE TABLE project_uploads (
  id                uuid PRIMARY KEY,
  project_id        uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  vendor_id         uuid REFERENCES vendors (id),
  uploaded_by       uuid REFERENCES users (id),
  stage             image_stage NOT NULL,
  kind              text NOT NULL CHECK (kind IN ('image', 'video')),
  -- processing: being checked or converted. failed: not a usable file (`failure` says why).
  status            text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'pending', 'approved', 'rejected', 'failed')),
  caption           text CHECK (length(caption) <= 500),
  storage_key       text UNIQUE,
  poster_key        text,
  mime_type         text CHECK (mime_type IN ('image/webp', 'video/mp4')),
  bytes             bigint CHECK (bytes > 0),
  width_px          integer,
  height_px         integer,
  duration_seconds  integer CHECK (duration_seconds >= 0),
  failure           text CHECK (length(failure) <= 300),
  -- Uploaded by someone who may review: published as soon as it is ready.
  auto_approve      boolean NOT NULL DEFAULT false,
  decided_by        uuid REFERENCES users (id),
  decided_at        timestamptz,
  decision_note     text CHECK (length(decision_note) <= 500),
  created_at        timestamptz NOT NULL DEFAULT now(),
  CHECK ((vendor_id IS NULL) <> (uploaded_by IS NULL)),
  CHECK (NOT auto_approve OR uploaded_by IS NOT NULL),
  CHECK ((status IN ('approved', 'rejected')) = (decided_at IS NOT NULL)),
  CHECK (status IN ('processing', 'failed') OR storage_key IS NOT NULL),
  CHECK ((status = 'failed') = (failure IS NOT NULL))
);
CREATE INDEX project_uploads_list_idx ON project_uploads (status, created_at DESC, id DESC);
CREATE INDEX project_uploads_project_idx ON project_uploads (project_id, created_at DESC);
CREATE INDEX project_uploads_vendor_idx ON project_uploads (vendor_id);
CREATE INDEX project_uploads_uploaded_by_idx ON project_uploads (uploaded_by);
CREATE INDEX project_uploads_decided_by_idx ON project_uploads (decided_by);

-- ---------- Families waiting for review ------------------------------------------
CREATE TABLE family_submissions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id       uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  vendor_id        uuid NOT NULL REFERENCES vendors (id),
  idempotency_key  uuid NOT NULL UNIQUE,
  head_of_family   text NOT NULL CHECK (length(head_of_family) BETWEEN 2 AND 160),
  family_count     integer NOT NULL DEFAULT 1 CHECK (family_count > 0),
  people_count     integer CHECK (people_count > 0),
  contact_enc      bytea,                              -- personal data, encrypted by the API
  notes            text CHECK (length(notes) <= 2000),
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by       uuid REFERENCES users (id),
  decided_at       timestamptz,
  decision_note    text CHECK (length(decision_note) <= 500),
  beneficiary_id   uuid UNIQUE REFERENCES beneficiaries (id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'pending') = (decided_at IS NULL))
);
CREATE INDEX family_submissions_list_idx ON family_submissions (status, created_at DESC, id DESC);
CREATE INDEX family_submissions_project_idx ON family_submissions (project_id, created_at DESC);
CREATE INDEX family_submissions_vendor_idx ON family_submissions (vendor_id);
CREATE INDEX family_submissions_decided_by_idx ON family_submissions (decided_by);

-- No row triggers on the account, upload and family tables: they hold a password hash, encrypted contacts and working
-- states. The API writes named audit entries instead.
GRANT SELECT, INSERT, UPDATE ON vendor_accounts, vendor_access_codes TO hope_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON vendor_sessions, project_videos, project_uploads, family_submissions TO hope_app;
GRANT SELECT ON project_videos, project_uploads TO hope_readonly;

-- ---------- Permission ------------------------------------------------------------
INSERT INTO permissions (code, description) VALUES
  ('media:review', 'Approve or reject project photos, videos and families before anyone else sees them');
INSERT INTO role_permissions (role_code, permission)
SELECT code, 'media:review' FROM roles WHERE is_super OR code IN ('admin', 'assistant_manager');

-- ---------- Notifications ---------------------------------------------------------
ALTER TABLE notifications DROP CONSTRAINT notifications_entity_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_entity_type_check
  CHECK (entity_type IN ('donor', 'donation', 'payment', 'project', 'import', 'anomaly', 'submission', 'media_review', 'family_review'));
INSERT INTO notification_kinds (code, label, tone, permission, sort_order) VALUES
  ('media_submitted', 'Photos or videos to review', 'warning', 'media:review', 9),
  ('families_submitted', 'Families to review', 'warning', 'media:review', 10);
INSERT INTO role_notification_kinds (role_code, kind_code)
SELECT p.role_code, k.code FROM role_permissions p CROSS JOIN (VALUES ('media_submitted'), ('families_submitted')) AS k (code)
WHERE p.permission = 'media:review';

-- ---------- Labels ----------------------------------------------------------------
ALTER TABLE status_labels DROP CONSTRAINT status_labels_kind_check;
ALTER TABLE status_labels ADD CONSTRAINT status_labels_kind_check CHECK (kind IN (
  'payment_status', 'project_status', 'receipt_status', 'image_stage', 'import_status', 'activity',
  'audit_table', 'audit_action', 'timeline_event', 'security_event', 'anomaly_kind', 'anomaly_severity',
  'gender', 'payment_mode', 'data_scope', 'portal_access', 'donor_link_status', 'donor_journey_step',
  'submission_status', 'review_status'));
INSERT INTO status_labels (kind, code, label, tone, sort_order) VALUES
  ('review_status', 'processing', 'Being prepared', 'neutral', 0),
  ('review_status', 'pending', 'Waiting for review', 'warning', 1),
  ('review_status', 'approved', 'Approved', 'success', 2),
  ('review_status', 'rejected', 'Rejected', 'danger', 3),
  ('review_status', 'failed', 'Not usable', 'danger', 4),
  ('audit_table', 'project_uploads', 'Photos and videos in review', 'neutral', 20),
  ('audit_table', 'project_videos', 'Project videos', 'neutral', 21),
  ('audit_table', 'family_submissions', 'Families in review', 'neutral', 22),
  ('audit_action', 'vendor_access_code_issued', 'Vendor code issued', 'info', 86),
  ('audit_action', 'vendor_access_revoked', 'Vendor access removed', 'warning', 87),
  ('audit_action', 'vendor_setup_completed', 'Vendor account set up', 'success', 88),
  ('audit_action', 'vendor_setup_failed', 'Vendor code refused', 'danger', 89),
  ('audit_action', 'vendor_login', 'Vendor signed in', 'neutral', 90),
  ('audit_action', 'vendor_login_failed', 'Vendor sign-in failed', 'danger', 91),
  ('audit_action', 'vendor_logout', 'Vendor signed out', 'neutral', 92),
  ('audit_action', 'vendor_refresh_reuse', 'Vendor stolen session blocked', 'danger', 93),
  ('audit_action', 'project_upload_approved', 'Photo or video approved', 'success', 94),
  ('audit_action', 'project_upload_rejected', 'Photo or video rejected', 'danger', 95),
  ('audit_action', 'project_upload_withdrawn', 'Photo or video withdrawn', 'neutral', 96),
  ('audit_action', 'project_video_deleted', 'Project video deleted', 'danger', 97),
  ('audit_action', 'family_submission_added', 'Family sent by vendor', 'neutral', 98),
  ('audit_action', 'family_submission_approved', 'Family approved', 'success', 99),
  ('audit_action', 'family_submission_rejected', 'Family rejected', 'danger', 100),
  ('audit_action', 'family_submission_withdrawn', 'Family withdrawn', 'neutral', 101)
ON CONFLICT (kind, code) DO NOTHING;
