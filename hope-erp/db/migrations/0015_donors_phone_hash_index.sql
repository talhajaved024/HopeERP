-- migrate:no-transaction
-- Search by a full phone number uses the blind index (0013).
CREATE INDEX CONCURRENTLY IF NOT EXISTS donors_phone_hash_idx ON app.donors (phone_hash)
  WHERE phone_hash IS NOT NULL;
