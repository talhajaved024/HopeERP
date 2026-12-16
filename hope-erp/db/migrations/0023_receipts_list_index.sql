-- migrate:no-transaction
-- The receipts list sorts by created_at, id (newest first).
CREATE INDEX CONCURRENTLY IF NOT EXISTS receipts_list_idx ON app.receipts (created_at DESC, id DESC);
