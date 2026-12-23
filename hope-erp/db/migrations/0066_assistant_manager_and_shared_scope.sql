-- Who sees and does what (owner's decisions, 23 Dec 2026).
--
--  * Manager Operations sees every donor and donation.
--  * Project managers see each other's records, not those of Finance, managers or others: a third data
--    scope, `role`: the records added by anyone with the same role. An API release that does not know it
--    treats it as `own` (it never shows more).
--  * Assistant Manager: Manager Operations appoints a staff member, who then works with this role until the
--    appointment is removed. Their own role stays on the account (`users.role`), so removing it gives back
--    exactly what they had. `users.effective_role` is the role that counts for access.
--    An assistant can do what Manager Operations can, except manage staff accounts (and with that appoint
--    assistants or open other people's portals).
--  * Lookups, project serials and the spreadsheet import came with `users:manage`. They are now a
--    permission of their own, `settings:manage`, so an assistant can have them.
SET search_path = app, public;

ALTER TABLE roles DROP CONSTRAINT roles_data_scope_check;
ALTER TABLE roles ADD CONSTRAINT roles_data_scope_check CHECK (data_scope IN ('all', 'role', 'own'));

INSERT INTO permissions (code, description) VALUES
  ('settings:manage', 'Manage lookups and project serials, and import spreadsheets');
INSERT INTO role_permissions (role_code, permission)
SELECT role_code, 'settings:manage' FROM role_permissions WHERE permission = 'users:manage';
UPDATE permissions SET description = 'Manage staff accounts and appoint Assistant Managers' WHERE code = 'users:manage';

INSERT INTO roles (code, label, description, sort_order, mfa_required, is_super, data_scope) VALUES
  ('assistant_manager', 'Assistant Manager',
   'Given to a staff member by Manager Operations, until removed. Everything Manager Operations can do, except managing staff accounts.',
   1, true, false, 'all');
INSERT INTO role_permissions (role_code, permission)
SELECT 'assistant_manager', permission FROM role_permissions WHERE role_code = 'admin' AND permission <> 'users:manage';
INSERT INTO role_notification_kinds (role_code, kind_code)
SELECT 'assistant_manager', kind_code FROM role_notification_kinds WHERE role_code = 'admin';

UPDATE roles
SET data_scope = 'all',
    description = 'Runs day-to-day operations: users, lookups, announcements and the audit log. Sees all records.'
WHERE code = 'admin';
UPDATE roles SET data_scope = 'role' WHERE code = 'project_manager';

ALTER TABLE users ADD COLUMN assistant_since timestamptz;
ALTER TABLE users ADD COLUMN effective_role text NOT NULL
  GENERATED ALWAYS AS (CASE WHEN assistant_since IS NULL THEN role ELSE 'assistant_manager' END) STORED;
-- An assistant is appointed on top of a role, never given as one.
ALTER TABLE users ADD CONSTRAINT users_assistant_is_appointed CHECK (role <> 'assistant_manager');

INSERT INTO status_labels (kind, code, label, tone, sort_order) VALUES
  ('data_scope', 'role', 'Shared within the role', 'info', 2),
  ('audit_action', 'assistant_appointed', 'Assistant Manager appointed', 'warning', 84),
  ('audit_action', 'assistant_removed', 'Assistant Manager removed', 'neutral', 85)
ON CONFLICT (kind, code) DO NOTHING;
