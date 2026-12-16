-- =====================================================================
-- HOPE Club ERP | one-time LOCAL database setup (PostgreSQL 16+)
--
-- Run ONCE as a superuser (postgres), from any directory:
--
--   & "C:\Program Files\PostgreSQL\17\bin\psql.exe" -h localhost -U postgres -f "E:\Hope ERP\db\setup-local.sql"
--
-- It creates the three project roles (via hope-erp/db/bootstrap/roles.sql, which holds no
-- passwords), sets DEVELOPMENT-ONLY passwords for the two login roles, creates the database
-- `hope_erp` owned by hope_migrator, and applies the role bootstrap inside it.
-- Tables are NOT created here: run `npm run db:migrate` afterwards.
-- Safe to re-run.
-- =====================================================================
\set ON_ERROR_STOP on

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hope_migrator') THEN
    CREATE ROLE hope_migrator LOGIN PASSWORD 'hope_migrator_dev';
  END IF;
END $$;

SELECT 'CREATE DATABASE hope_erp OWNER hope_migrator ENCODING ''UTF8'' TEMPLATE template0'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'hope_erp')\gexec

\connect hope_erp

-- roles hope_app / hope_readonly, public-schema lockdown, per-role settings
\ir ../hope-erp/db/bootstrap/roles.sql

-- Development-only passwords (never use these anywhere else; production sets real ones,
-- docs/deployment-vps.md §7). Matches DATABASE_URL / MIGRATION_DATABASE_URL in .env.example.
ALTER ROLE hope_app      PASSWORD 'hope_app_dev';
ALTER ROLE hope_migrator PASSWORD 'hope_migrator_dev';

REVOKE CONNECT ON DATABASE hope_erp FROM PUBLIC;
GRANT  CONNECT ON DATABASE hope_erp TO hope_migrator, hope_app, hope_readonly;

-- Record that the bootstrap ran, so `npm run db:migrate` (which connects as the
-- non-superuser hope_migrator locally) does not try to re-apply it.
CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename   text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.schema_migrations OWNER TO hope_migrator;
INSERT INTO public.schema_migrations (filename) VALUES ('bootstrap/roles.sql')
ON CONFLICT DO NOTHING;

\echo
\echo 'hope_erp is ready. Next: npm run db:migrate'
