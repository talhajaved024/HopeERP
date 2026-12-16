-- migrate:no-transaction
-- Index the payments.method foreign key (0007). One statement per file: CONCURRENTLY cannot run
-- in a transaction, and the migrator sends a file as one query.
CREATE INDEX CONCURRENTLY IF NOT EXISTS payments_method_idx ON app.payments (method);
