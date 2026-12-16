-- Record No starts at 1 (owner's correction, 4 Dec 2026).
--
-- 0032 started donation_record_no_seq at 14477 to continue the club's tracking sheet. That sheet was
-- only a reference for the donation form's structure; the club's own Record Nos start at 1.
--
-- Existing donations are renumbered 1..N in their current Record No order (the order they were
-- given), and the sequence continues from N + 1. Each change is in the audit log as
-- RECORD_NO_RENUMBERED. Nothing else refers to record_no: links and allocations use donations.id.
SET search_path = app, public;

-- Every existing number is >= 14477, so the new numbers 1..N cannot collide with an old one while
-- the unique index donations_record_no_uq is checked row by row (refuse if that ever stops holding).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM donations WHERE record_no <= (SELECT count(*) FROM donations)) THEN
    RAISE EXCEPTION 'Record Nos already overlap 1..N; renumber by hand';
  END IF;
END $$;

SELECT set_config('app.audit_action', 'RECORD_NO_RENUMBERED', true);

UPDATE donations d
SET record_no = n.new_no
FROM (SELECT id, row_number() OVER (ORDER BY record_no, id) AS new_no FROM donations) n
WHERE d.id = n.id;

-- Next donation gets N + 1; on an empty table, 1.
ALTER SEQUENCE donation_record_no_seq START WITH 1 MINVALUE 1;
SELECT setval('donation_record_no_seq',
              GREATEST((SELECT max(record_no) FROM donations), 1),
              EXISTS (SELECT 1 FROM donations));

SELECT set_config('app.audit_action', '', true);

INSERT INTO status_labels (kind, code, label, tone, sort_order) VALUES
  ('audit_action', 'record_no_renumbered', 'Record No renumbered', 'neutral', 65);
