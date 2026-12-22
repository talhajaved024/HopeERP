-- Donor submissions, continued (owner's decisions, 22 Dec 2026).
--  * The reference number on the donor's payment slip is required and identifies the payment: the same one
--    is not taken twice. It is compared without spaces, dashes and case.
--  * A donor signed in to the donor portal can send a donation too. It waits for staff like a form sent
--    through a link. It goes to the staff member who added the donor; with no such person (the donor
--    registered online, or that account is closed) only roles that see all records see it.
--  * Rejected submissions are deleted 90 days after the decision, with their payment proof. The audit log
--    is kept for good, so it never holds what the donor typed.
SET search_path = app, public;

CREATE FUNCTION reference_key(reference text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT pg_catalog.upper(pg_catalog.regexp_replace(reference, '[^A-Za-z0-9]', '', 'g'))
$$;

ALTER TABLE donation_submissions
  ADD COLUMN donor_id uuid REFERENCES donors (id),     -- sent from this donor's portal account
  ALTER COLUMN link_id DROP NOT NULL,
  ALTER COLUMN owner_id DROP NOT NULL,
  ALTER COLUMN phone_enc DROP NOT NULL,
  ALTER COLUMN phone_hash DROP NOT NULL,
  ALTER COLUMN transaction_ref SET NOT NULL,
  ADD CONSTRAINT donation_submissions_origin CHECK ((link_id IS NULL) <> (donor_id IS NULL)),
  ADD CONSTRAINT donation_submissions_link_details
    CHECK (link_id IS NULL OR (owner_id IS NOT NULL AND phone_enc IS NOT NULL AND phone_hash IS NOT NULL)),
  ADD CONSTRAINT donation_submissions_reference CHECK (length(reference_key(transaction_ref)) >= 3);
CREATE INDEX donation_submissions_donor_idx ON donation_submissions (donor_id, created_at DESC) WHERE donor_id IS NOT NULL;
CREATE INDEX donation_submissions_reference_idx ON donation_submissions (reference_key(transaction_ref)) WHERE status = 'pending';
CREATE INDEX donation_submissions_rejected_idx ON donation_submissions (decided_at) WHERE status = 'rejected';

-- As audit_row, without the columns named in the trigger's arguments.
CREATE FUNCTION audit_row_without() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = app, public AS $$
DECLARE v_hidden text[] := TG_ARGV::text[];
BEGIN
  INSERT INTO audit_log (actor_id, action, table_name, record_id, old_data, new_data, ip_address)
  VALUES (NULLIF(current_setting('app.user_id', true), '')::uuid,
          COALESCE(NULLIF(current_setting('app.audit_action', true), ''), TG_OP),
          TG_TABLE_NAME,
          COALESCE(NEW.id, OLD.id),
          CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) - v_hidden END,
          CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) - v_hidden END,
          NULLIF(current_setting('app.client_ip', true), '')::inet);
  RETURN NULL;
END $$;
DROP TRIGGER donation_submissions_audit ON donation_submissions;
CREATE TRIGGER donation_submissions_audit AFTER INSERT OR UPDATE OR DELETE ON donation_submissions
  FOR EACH ROW EXECUTE FUNCTION audit_row_without(
    'full_name', 'gender', 'phone_enc', 'phone_hash', 'email_enc', 'email_hash', 'city', 'country',
    'purpose', 'beneficiary_name', 'transaction_ref', 'request_hash', 'decision_note');

-- The API may delete a submission only when its 90 days are over.
CREATE FUNCTION guard_submission_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'rejected' OR OLD.decided_at > now() - interval '90 days' THEN
    RAISE EXCEPTION 'Only submissions rejected more than 90 days ago can be deleted' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER donation_submissions_guard_delete BEFORE DELETE ON donation_submissions
  FOR EACH ROW EXECUTE FUNCTION guard_submission_delete();
GRANT DELETE ON donation_submissions TO hope_app;
