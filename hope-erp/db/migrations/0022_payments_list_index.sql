-- migrate:no-transaction
-- The payments list sorts by payment_date, id (newest first).
CREATE INDEX CONCURRENTLY IF NOT EXISTS payments_list_idx ON app.payments (payment_date DESC, id DESC);
