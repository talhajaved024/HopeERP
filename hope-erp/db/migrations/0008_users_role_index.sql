-- migrate:no-transaction
-- Index the users.role foreign key (0007). One statement per file: CONCURRENTLY cannot run in a
-- transaction, and the migrator sends a file as one query.
CREATE INDEX CONCURRENTLY IF NOT EXISTS users_role_idx ON app.users (role);
