-- migrate:no-transaction
-- One active donor per phone number (owner's rule, 16 Dec 2026), except the donors that already shared a number that day (0048). donors_phone_hash_idx stays for exact lookups of every donor.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS donors_phone_hash_uq ON app.donors (phone_hash) WHERE deleted_at IS NULL AND phone_hash IS NOT NULL AND NOT phone_shared_before_rule;
