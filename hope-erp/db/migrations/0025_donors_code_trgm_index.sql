-- migrate:no-transaction
-- Donor search matches the code by prefix (ILIKE 'D-001%') next to the name (trigram, 0001). Without
-- an index on the code, the OR made every search read the whole donors table.
CREATE INDEX CONCURRENTLY IF NOT EXISTS donors_code_trgm_idx ON app.donors USING gin (donor_code gin_trgm_ops);
