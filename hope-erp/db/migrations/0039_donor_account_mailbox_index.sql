-- migrate:no-transaction
-- One donor account per mailbox (see 0038). Rows not backfilled yet have NULL and do not collide.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS donor_accounts_mailbox_hash_uq
  ON app.donor_accounts (mailbox_hash);
