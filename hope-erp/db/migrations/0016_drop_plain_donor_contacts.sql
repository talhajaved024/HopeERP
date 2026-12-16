-- Donor email and phone encryption, step 3 of 3: no readable copy is left anywhere.
SET search_path = app, public;

-- Refuse to run before every existing donor was encrypted (step 2), or data would be lost.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM donors WHERE email IS NOT NULL OR phone IS NOT NULL) THEN
    RAISE EXCEPTION 'Donor contacts are not encrypted yet. Run `npm run db:encrypt-donor-contacts`, then `npm run db:migrate` again.';
  END IF;
END $$;

DROP INDEX IF EXISTS donors_email_uq;
ALTER TABLE donors DROP COLUMN email, DROP COLUMN phone;

-- The audit trigger stored whole donor rows, so older entries hold plain addresses and numbers.
-- Remove just those two values from history; who changed which donor, and when, stays recorded.
UPDATE audit_log
SET old_data = CASE WHEN old_data ? 'email' OR old_data ? 'phone' THEN old_data - 'email' - 'phone' ELSE old_data END,
    new_data = CASE WHEN new_data ? 'email' OR new_data ? 'phone' THEN new_data - 'email' - 'phone' ELSE new_data END
WHERE table_name = 'donors' AND (old_data ?| ARRAY['email', 'phone'] OR new_data ?| ARRAY['email', 'phone']);
