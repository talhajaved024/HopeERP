-- migrate:no-transaction
-- The donations list sorts by donation_date, id (newest first): without this index every page
-- read and sorted every donation (and joined every donor) to show fifty.
CREATE INDEX CONCURRENTLY IF NOT EXISTS donations_list_idx ON app.donations (donation_date DESC, id DESC);
