-- One donor account per mailbox.
--
-- donor_accounts.email_hash is the blind index of the address exactly as it was typed, and it is
-- unique. That stops the same spelling twice, but not the same mailbox under two spellings:
-- Gmail delivers "ali.khan@gmail.com", "alikhan@gmail.com", "alikhan+hope@gmail.com" and
-- "alikhan@googlemail.com" to one person. Someone who registered with a password under one
-- spelling and then used "Continue with Google" (which reports the address as Google holds it)
-- got a second account, and a second donor record.
--
-- mailbox_hash is the blind index of the address in its canonical form (the API's
-- `canonicalEmail`): unique, and what sign-in, registration and Google sign-in look accounts up
-- by. Three steps, like the donor contact encryption (0013-0016), because the hash needs the
-- API's key and cannot be computed in SQL:
--   0038  adds the column (this file)
--   npm run db:backfill-donor-mailboxes   fills it for existing accounts
--   0039  unique index; 0040 makes the column mandatory (refuses to run until the backfill is done)
-- A new database has no accounts, so all three run straight through.
SET search_path = app, public;

ALTER TABLE donor_accounts
  ADD COLUMN mailbox_hash bytea CHECK (octet_length(mailbox_hash) = 32);

INSERT INTO status_labels (kind, code, label, tone, sort_order) VALUES
  ('audit_action', 'donor_google_replaced', 'Donor Google identity replaced', 'warning', 61),
  ('audit_action', 'donor_google_refused', 'Donor Google sign-in refused', 'warning', 62);
