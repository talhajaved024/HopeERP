-- Every donor account has its mailbox hash (see 0038). Refuses to run while any is missing.
SET search_path = app, public;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM donor_accounts WHERE mailbox_hash IS NULL) THEN
    RAISE EXCEPTION 'Some donor accounts have no mailbox hash yet. Run "npm run db:backfill-donor-mailboxes", then "npm run db:migrate" again.';
  END IF;
END $$;

ALTER TABLE donor_accounts ALTER COLUMN mailbox_hash SET NOT NULL;
