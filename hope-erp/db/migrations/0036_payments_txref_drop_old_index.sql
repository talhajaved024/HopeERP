-- migrate:no-transaction
-- Replaced by payments_txref_active_uq (0035), which leaves reversed payments out.
DROP INDEX CONCURRENTLY IF EXISTS app.payments_txref_uq;
