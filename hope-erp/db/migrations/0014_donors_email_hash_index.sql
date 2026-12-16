-- migrate:no-transaction
-- One active donor per email address, now enforced on the blind index (0013). One statement per
-- file: CONCURRENTLY cannot run in a transaction, and the migrator sends a file as one query.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS donors_email_hash_uq ON app.donors (email_hash)
  WHERE email_hash IS NOT NULL AND deleted_at IS NULL;
