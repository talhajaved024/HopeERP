-- Announcements: a message from the club to every donor who has a portal account.
--
--   announcements        what was written, by whom, and until when it is shown. Never deleted:
--                        an announcement is withdrawn, so what donors were told stays on record.
--   announcement_reads   which donor account has seen which announcement (the donor's unread count).
--
-- Who may write them is the new `announcements:manage` permission, held by super admins and
-- administrators (owner's rule, 30 Nov 2026). Like every permission it is data: another role can
-- be given it with one row in role_permissions.
SET search_path = app, public;

INSERT INTO permissions (code, description) VALUES
  ('announcements:manage', 'Write, change and withdraw announcements shown to donors');
INSERT INTO role_permissions (role_code, permission)
SELECT code, 'announcements:manage' FROM roles WHERE is_super OR code = 'admin';

CREATE TABLE announcements (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title        text NOT NULL CHECK (length(title) BETWEEN 3 AND 120),
  -- Plain text. The portal shows it as text, never as HTML.
  body         text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  published_at timestamptz NOT NULL DEFAULT now(),
  -- Last day it is shown to donors (a calendar date in the club's time zone). NULL: until withdrawn.
  expires_on   date,
  withdrawn_at timestamptz,
  withdrawn_by uuid REFERENCES users (id),
  created_by   uuid NOT NULL REFERENCES users (id),
  updated_by   uuid REFERENCES users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK ((withdrawn_at IS NULL) = (withdrawn_by IS NULL))
);
CREATE INDEX announcements_list_idx ON announcements (published_at DESC, id DESC);
CREATE INDEX announcements_created_by_idx ON announcements (created_by);
CREATE INDEX announcements_updated_by_idx ON announcements (updated_by);
CREATE INDEX announcements_withdrawn_by_idx ON announcements (withdrawn_by);
CREATE TRIGGER announcements_touch BEFORE UPDATE ON announcements
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER announcements_audit AFTER INSERT OR UPDATE OR DELETE ON announcements
  FOR EACH ROW EXECUTE FUNCTION audit_row();

CREATE TABLE announcement_reads (
  announcement_id uuid NOT NULL REFERENCES announcements (id) ON DELETE CASCADE,
  account_id      uuid NOT NULL REFERENCES donor_accounts (id) ON DELETE CASCADE,
  read_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (announcement_id, account_id)
);
CREATE INDEX announcement_reads_account_idx ON announcement_reads (account_id);

-- No DELETE for the API: announcements are withdrawn, and a read mark is never taken back.
GRANT SELECT, INSERT, UPDATE ON announcements TO hope_app;
GRANT SELECT, INSERT ON announcement_reads TO hope_app;
GRANT SELECT ON announcements, announcement_reads TO hope_readonly;

INSERT INTO status_labels (kind, code, label, tone, sort_order) VALUES
  ('audit_table', 'announcements', 'Announcements', 'neutral', 13);
