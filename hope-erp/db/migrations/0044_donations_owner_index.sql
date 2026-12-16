-- migrate:no-transaction
-- The donations list of a user who sees only their own records (0043): their donations, newest
-- first, without reading everyone else's. Payments, receipts and allocations reach the owner
-- through their donation's primary key. Built concurrently: donations stay writable meanwhile.
CREATE INDEX CONCURRENTLY IF NOT EXISTS donations_owner_list_idx ON app.donations (created_by, donation_date DESC, id DESC);
