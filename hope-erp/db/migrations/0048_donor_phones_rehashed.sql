-- Phone numbers are matched in one canonical form since 0046 (owner's rule, 16 Dec 2026: one
-- active donor per phone number). "0300 1234567" and "+92 300 1234567" are the same number, so
-- every stored phone hash is recomputed by `npm run db:rehash-donor-phones` first. Refuses to run
-- until that script has finished.
--
-- The rule applies from 16 Dec 2026 on (owner's decision, same day): active donors that already
-- share a number are left as they are and marked `phone_shared_before_rule`. The unique index
-- (0049) skips them; the API still refuses any new donor, or changed number, that matches one of
-- them. Changing such a donor's number clears the mark.
SET search_path = app, public;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM donors WHERE phone_enc IS NOT NULL)
     AND NOT EXISTS (SELECT 1 FROM data_backfills WHERE name = 'donor_phone_hash_v2') THEN
    RAISE EXCEPTION 'Donor phone numbers have not been re-indexed yet. Run "npm run db:rehash-donor-phones", then "npm run db:migrate" again.';
  END IF;
END $$;

INSERT INTO data_backfills (name) VALUES ('donor_phone_hash_v2') ON CONFLICT (name) DO NOTHING;

ALTER TABLE donors ADD COLUMN phone_shared_before_rule boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN donors.phone_shared_before_rule IS
  'Shared its phone number with another active donor when the one-donor-per-number rule began (16 Dec 2026); kept as it was.';

SELECT set_config('app.audit_action', 'DONOR_PHONES_REHASHED', true);
UPDATE donors d SET phone_shared_before_rule = true
WHERE d.deleted_at IS NULL AND d.phone_hash IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM donors o
    WHERE o.id <> d.id AND o.deleted_at IS NULL AND o.phone_hash = d.phone_hash
  );
