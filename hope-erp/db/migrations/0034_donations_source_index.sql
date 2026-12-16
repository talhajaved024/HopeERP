-- migrate:no-transaction
-- Index the donations.source_code foreign key (0032).
CREATE INDEX CONCURRENTLY IF NOT EXISTS donations_source_idx ON app.donations (source_code) WHERE source_code IS NOT NULL;
