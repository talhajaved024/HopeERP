#!/usr/bin/env bash
# Runs ONCE, when PostgreSQL starts on an empty data folder (/opt/hope-erp/database): the official image runs every
# script in /docker-entrypoint-initdb.d only then. Creates the login roles with the passwords from /opt/hope-erp/.env
# and an EMPTY hope_erp database (no users, donors or donations; the migrate service adds the tables and the
# reference lists). Same steps as db/setup-local.sql, with real passwords passed as psql variables, never as text.
set -euo pipefail
: "${DB_APP_PASSWORD:?DB_APP_PASSWORD is required}"
: "${DB_MIGRATOR_PASSWORD:?DB_MIGRATOR_PASSWORD is required}"

psql -v ON_ERROR_STOP=1 --username postgres --dbname postgres -v mig_pw="$DB_MIGRATOR_PASSWORD" <<'SQL'
CREATE ROLE hope_migrator LOGIN PASSWORD :'mig_pw';
CREATE DATABASE hope_erp OWNER hope_migrator ENCODING 'UTF8' TEMPLATE template0;
SQL

psql -v ON_ERROR_STOP=1 --username postgres --dbname hope_erp \
  -v app_pw="$DB_APP_PASSWORD" -v mig_pw="$DB_MIGRATOR_PASSWORD" <<'SQL'
-- roles hope_app / hope_readonly, public-schema lockdown, per-role settings (created without passwords)
\i /hope-bootstrap/roles.sql
ALTER ROLE hope_app      PASSWORD :'app_pw';
ALTER ROLE hope_migrator PASSWORD :'mig_pw';
REVOKE CONNECT ON DATABASE hope_erp FROM PUBLIC;
GRANT  CONNECT ON DATABASE hope_erp TO hope_migrator, hope_app, hope_readonly;
-- The slowest queries, visible to the operator (shared_preload_libraries in compose.yaml).
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
-- Record the bootstrap, so the migrate service (hope_migrator, not a superuser) does not re-apply it.
CREATE TABLE public.schema_migrations (filename text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.schema_migrations OWNER TO hope_migrator;
INSERT INTO public.schema_migrations (filename) VALUES ('bootstrap/roles.sql');
SQL
echo "hope_erp created (empty). Next: the migrate service."
