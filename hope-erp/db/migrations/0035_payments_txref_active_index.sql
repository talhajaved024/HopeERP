-- migrate:no-transaction
-- A Transaction ID is unique among payments that are NOT reversed (owner's rule, 29 Nov 2026).
-- Before, a reversed payment kept its Transaction ID for ever, so a payment recorded against the
-- wrong donation and reversed could not be recorded again against the right one.
-- The new index is built first, so there is never a moment without a uniqueness check.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS payments_txref_active_uq ON app.payments (method, transaction_ref) WHERE transaction_ref IS NOT NULL AND NOT is_reversed;
