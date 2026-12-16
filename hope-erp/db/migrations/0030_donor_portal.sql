-- Donor portal: donors sign in to see their own donations, the progress of the projects those
-- donations fund, and the photos and videos staff share with them.
--
--   donor_accounts      a donor's own sign-in. Separate from app.users on purpose: a donor
--                       account has no role and no permission, and can never reach a staff route.
--                       The email is stored like donor contacts (0013): ciphertext plus a keyed
--                       blind index for the sign-in lookup. A password, a Google identity, or both.
--   donor_sessions      refresh tokens (hashed), rotated on every use, like refresh_sessions.
--   donor_email_tokens  single-use links: confirm the email address, reset the password.
--   donation_media      photos and videos staff attach to one donation for its donor to see.
--
-- Linking rule (owner's decision, 29 Nov 2026): an account is linked to a donor record only once
-- its email address is verified (the emailed link, or Google's verified address). If an active
-- donor record has that address the account is linked to it; otherwise a new donor record is
-- created and staff are notified. Until then donor_id is NULL and nothing can be read.
SET search_path = app, public;

CREATE TABLE donor_accounts (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  donor_id          uuid UNIQUE REFERENCES donors (id) ON DELETE RESTRICT,
  full_name         text NOT NULL CHECK (length(full_name) BETWEEN 2 AND 160),
  email_enc         bytea NOT NULL,
  email_hash        bytea NOT NULL UNIQUE CHECK (octet_length(email_hash) = 32),
  password_hash     text,                              -- argon2id; NULL for Google-only accounts
  google_sub        text UNIQUE,                       -- Google's stable account id
  email_verified_at timestamptz,
  is_active         boolean NOT NULL DEFAULT true,
  failed_logins     smallint NOT NULL DEFAULT 0,
  locked_until      timestamptz,
  last_login_at     timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (password_hash IS NOT NULL OR google_sub IS NOT NULL),
  -- A linked account is always a verified one.
  CHECK (donor_id IS NULL OR email_verified_at IS NOT NULL)
);
CREATE TRIGGER donor_accounts_touch BEFORE UPDATE ON donor_accounts
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE donor_sessions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES donor_accounts (id) ON DELETE CASCADE,
  family_id   uuid NOT NULL,
  token_hash  bytea NOT NULL UNIQUE,                   -- sha256 of the opaque token
  user_agent  text,
  ip_address  inet,
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX donor_sessions_account_idx ON donor_sessions (account_id) WHERE revoked_at IS NULL;
CREATE INDEX donor_sessions_family_idx ON donor_sessions (family_id);

CREATE TABLE donor_email_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES donor_accounts (id) ON DELETE CASCADE,
  purpose     text NOT NULL CHECK (purpose IN ('verify', 'reset')),
  token_hash  bytea NOT NULL UNIQUE,                   -- sha256; the link itself is never stored
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX donor_email_tokens_account_idx ON donor_email_tokens (account_id, purpose) WHERE used_at IS NULL;

-- Photos are stored as WebP variants (storage_key is the largest, like project_images); videos
-- are stored as uploaded, at most 100 MB (owner's decision), MP4 or WebM.
CREATE TABLE donation_media (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  donation_id   uuid NOT NULL REFERENCES donations (id) ON DELETE RESTRICT,
  kind          text NOT NULL CHECK (kind IN ('image', 'video')),
  storage_key   text NOT NULL UNIQUE,
  mime_type     text NOT NULL CHECK (mime_type IN ('image/webp', 'video/mp4', 'video/webm')),
  bytes         bigint NOT NULL CHECK (bytes BETWEEN 1 AND 104857600),
  width_px      integer,
  height_px     integer,
  caption       text CHECK (length(caption) <= 500),
  sort_order    smallint NOT NULL DEFAULT 0,
  uploaded_by   uuid REFERENCES users (id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'image') = (mime_type = 'image/webp'))
);
CREATE INDEX donation_media_donation_idx ON donation_media (donation_id, sort_order, created_at);
CREATE INDEX donation_media_uploaded_by_idx ON donation_media (uploaded_by);
CREATE TRIGGER donation_media_audit AFTER INSERT OR UPDATE OR DELETE ON donation_media
  FOR EACH ROW EXECUTE FUNCTION audit_row();

-- donor_accounts has no row trigger: it holds a password hash and an encrypted address, and
-- every sign-in updates it. The API writes named audit entries instead (DONOR_REGISTERED,
-- DONOR_LOGIN, ...), with table_name 'donor_accounts' and the account id as the record.
GRANT SELECT, INSERT, UPDATE ON donor_accounts TO hope_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON donor_sessions, donor_email_tokens, donation_media TO hope_app;
GRANT SELECT ON donor_accounts, donation_media TO hope_readonly;

-- Staff hear about a registration that created a new donor record (no existing one matched).
INSERT INTO notification_kinds (code, label, tone, permission, sort_order) VALUES
  ('donor_registered', 'Donor registered online', 'primary', 'donors:read', 6);
INSERT INTO role_notification_kinds (role_code, kind_code)
SELECT r.code, 'donor_registered' FROM roles r WHERE r.is_super OR r.code = 'admin';

INSERT INTO status_labels (kind, code, label, tone, sort_order) VALUES
  ('audit_table', 'donor_accounts', 'Donor accounts', 'neutral', 11),
  ('audit_table', 'donation_media', 'Donation photos and videos', 'neutral', 12),
  ('audit_action', 'donor_registered', 'Donor registered', 'neutral', 50),
  ('audit_action', 'donor_email_verified', 'Donor email confirmed', 'success', 51),
  ('audit_action', 'donor_linked', 'Donor account linked', 'info', 52),
  ('audit_action', 'donor_login', 'Donor signed in', 'neutral', 53),
  ('audit_action', 'donor_login_failed', 'Donor sign-in failed', 'danger', 54),
  ('audit_action', 'donor_logout', 'Donor signed out', 'neutral', 55),
  ('audit_action', 'donor_refresh_reuse', 'Donor stolen session blocked', 'danger', 56),
  ('audit_action', 'donor_password_reset_requested', 'Donor password reset requested', 'neutral', 57),
  ('audit_action', 'donor_password_reset', 'Donor password reset', 'neutral', 58),
  ('audit_action', 'donor_receipt_downloaded', 'Donor downloaded a receipt', 'neutral', 59),
  ('audit_action', 'donation_media_deleted', 'Donation photo or video removed', 'danger', 60);
