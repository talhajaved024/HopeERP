-- =====================================================================
-- HOPE Club ERP  |  migration 0002_codes_and_auth_tokens
--   * human-readable code generators for donors (DN-000001) and
--     projects (HP-YYYY-NNNN)
--   * storage for single-use password-reset tokens and MFA recovery codes
--     (docs/02-backend.md §5 requires both; 0001 had no tables for them)
-- =====================================================================
SET search_path = app, public;

-- ---------- Donor codes ---------------------------------------------
CREATE SEQUENCE donor_code_seq AS integer START 1;

CREATE FUNCTION next_donor_code() RETURNS text LANGUAGE sql AS $$
  SELECT 'DN-' || lpad(nextval('app.donor_code_seq')::text, 6, '0')
$$;

-- ---------- Project codes (per-year counter, same pattern as receipts)
CREATE TABLE project_counters (
  code_year   smallint PRIMARY KEY,
  last_value  integer NOT NULL DEFAULT 0
);

CREATE FUNCTION next_project_code(p_date date DEFAULT current_date)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_year smallint := extract(year FROM p_date); v_n integer;
BEGIN
  INSERT INTO app.project_counters AS c (code_year, last_value) VALUES (v_year, 1)
  ON CONFLICT (code_year) DO UPDATE SET last_value = c.last_value + 1
  RETURNING last_value INTO v_n;
  RETURN format('HP-%s-%s', v_year, lpad(v_n::text, 4, '0'));
END $$;

-- ---------- Password reset tokens (sha256 stored, single use) --------
CREATE TABLE password_reset_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  bytea NOT NULL UNIQUE,                 -- sha256 of the emailed token
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX password_reset_tokens_user_idx ON password_reset_tokens (user_id);

-- ---------- MFA recovery codes (argon2 hashes, single use) -----------
CREATE TABLE mfa_recovery_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash   text NOT NULL,                         -- argon2id encoded string
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mfa_recovery_codes_user_idx ON mfa_recovery_codes (user_id) WHERE used_at IS NULL;

-- ---------- Privileges ----------------------------------------------
GRANT USAGE ON SEQUENCE donor_code_seq TO hope_app;
GRANT SELECT, INSERT, UPDATE ON project_counters, password_reset_tokens, mfa_recovery_codes TO hope_app;
GRANT DELETE ON password_reset_tokens, mfa_recovery_codes TO hope_app;
GRANT SELECT ON project_counters TO hope_readonly;
