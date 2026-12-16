-- migrate:no-transaction
-- The donors list (newest first, keyset pages on created_at, id) reads only the rows it shows
-- instead of reading and sorting the whole table (load test, 26 Nov 2026).
CREATE INDEX CONCURRENTLY IF NOT EXISTS donors_list_idx ON app.donors (created_at DESC, id DESC)
  WHERE deleted_at IS NULL;
