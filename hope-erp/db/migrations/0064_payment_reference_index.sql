-- migrate:no-transaction
-- Finds a payment by the reference number on its slip, however it was typed (0063). Built concurrently: payments stay writable meanwhile.
CREATE INDEX CONCURRENTLY IF NOT EXISTS payments_reference_key_idx ON app.payments (app.reference_key(transaction_ref)) WHERE transaction_ref IS NOT NULL AND NOT is_reversed;
