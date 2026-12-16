-- Run ONCE as a superuser before db/migrations (npm run db:migrate does this).
--
-- No passwords here (security audit L1): a script in the repository must never leave guessable
-- credentials behind. The login roles are created without a password, so nobody can sign in as
-- them until a password is set by whoever installs the database:
--   * production: right after this script, from the secrets (docs/deployment-vps.md §7):
--       psql -v app_pw="$APP_PASSWORD" -v mig_pw="$MIGRATOR_PASSWORD" <<'SQL'
--       ALTER ROLE hope_app      PASSWORD :'app_pw';
--       ALTER ROLE hope_migrator PASSWORD :'mig_pw';
--       SQL
--   * local development: db/setup-local.sql sets the development-only passwords;
--   * throwaway test databases: backend/test/global-setup.ts and backend/scripts/e2e-api.ts.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hope_migrator') THEN
    CREATE ROLE hope_migrator LOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hope_app') THEN
    CREATE ROLE hope_app LOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hope_readonly') THEN
    CREATE ROLE hope_readonly NOLOGIN;
  END IF;
END $$;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO hope_migrator, hope_app, hope_readonly;

ALTER ROLE hope_app      SET search_path = app, public;
ALTER ROLE hope_app      SET statement_timeout = '15s';
ALTER ROLE hope_app      SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE hope_readonly SET search_path = app, public;
ALTER ROLE hope_readonly SET default_transaction_read_only = on;
