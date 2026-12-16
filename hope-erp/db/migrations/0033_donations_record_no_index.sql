-- migrate:no-transaction
-- One Record No per donation (0032). One statement per file: CONCURRENTLY cannot run in a
-- transaction, and the migrator sends a file as one query.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS donations_record_no_uq ON app.donations (record_no);
