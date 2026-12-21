-- Two people editing one record (owner's decision, 21 Dec 2026): the second one is told, instead of
-- overwriting the first. `revision` goes up when someone changes the record itself. `updated_at` can't be
-- used: it also moves when a payment is recorded (donations) or a donor is added (project serials).
SET search_path = app, public;

-- Arguments: the columns the system keeps by itself on that table.
CREATE FUNCTION bump_revision() RETURNS trigger LANGUAGE plpgsql SET search_path = app, public AS $$
DECLARE v_ignored text[] := ARRAY['revision', 'updated_at'] || COALESCE(TG_ARGV::text[], '{}');
BEGIN
  NEW.revision := OLD.revision
    + CASE WHEN to_jsonb(NEW) - v_ignored IS DISTINCT FROM to_jsonb(OLD) - v_ignored THEN 1 ELSE 0 END;
  RETURN NEW;
END $$;

ALTER TABLE donors    ADD COLUMN revision integer NOT NULL DEFAULT 1;
ALTER TABLE donations ADD COLUMN revision integer NOT NULL DEFAULT 1;
ALTER TABLE payments  ADD COLUMN revision integer NOT NULL DEFAULT 1;
ALTER TABLE projects  ADD COLUMN revision integer NOT NULL DEFAULT 1;
ALTER TABLE vendors   ADD COLUMN revision integer NOT NULL DEFAULT 1;

-- Contacts are encrypted anew at every save; their hashes say whether they changed.
CREATE TRIGGER donors_version    BEFORE UPDATE ON donors    FOR EACH ROW EXECUTE FUNCTION bump_revision('email_enc', 'phone_enc');
CREATE TRIGGER donations_version BEFORE UPDATE ON donations FOR EACH ROW EXECUTE FUNCTION bump_revision('amount_paid', 'status');
CREATE TRIGGER payments_version  BEFORE UPDATE ON payments  FOR EACH ROW EXECUTE FUNCTION bump_revision();
CREATE TRIGGER projects_version  BEFORE UPDATE ON projects  FOR EACH ROW EXECUTE FUNCTION bump_revision('project_code');
CREATE TRIGGER vendors_version   BEFORE UPDATE ON vendors   FOR EACH ROW EXECUTE FUNCTION bump_revision('phone_hash');

-- As in 0004, without the revision: it is not something a person changed.
CREATE OR REPLACE FUNCTION app.audit_row() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = app, public AS $$
BEGIN
  INSERT INTO audit_log (actor_id, action, table_name, record_id, old_data, new_data, ip_address)
  VALUES (NULLIF(current_setting('app.user_id', true), '')::uuid,
          COALESCE(NULLIF(current_setting('app.audit_action', true), ''), TG_OP),
          TG_TABLE_NAME,
          COALESCE(NEW.id, OLD.id),
          CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) - 'password_hash' - 'revision' END,
          CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) - 'password_hash' - 'revision' END,
          NULLIF(current_setting('app.client_ip', true), '')::inet);
  RETURN NULL;
END $$;
