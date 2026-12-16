-- migrate:no-transaction
-- One payment per form submission (security assessment SEC-003, see 0041). Built concurrently:
-- payments stay writable while it is created.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS payments_idempotency_key_uq ON app.payments (idempotency_key) WHERE idempotency_key IS NOT NULL;
