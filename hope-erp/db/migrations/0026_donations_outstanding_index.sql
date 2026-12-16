-- migrate:no-transaction
-- The dashboard's live "outstanding" total (per currency, over pending and partially paid
-- donations) is answered from this index alone, without reading the donations themselves.
CREATE INDEX CONCURRENTLY IF NOT EXISTS donations_outstanding_totals_idx ON app.donations (currency)
  INCLUDE (amount, amount_paid) WHERE status IN ('pending', 'partially_paid');
