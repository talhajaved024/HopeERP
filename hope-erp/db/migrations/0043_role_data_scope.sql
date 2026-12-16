-- Who sees which records (owner's rule, 4 Dec 2026).
--
-- Each role has a data scope:
--   all  every record (super admin, always);
--   own  only the records the user added. A donation and everything on it (payments, receipts,
--        allocations, photos and videos) belongs to whoever recorded the donation; a donor
--        belongs to whoever added it. Donor names and codes, projects, campaigns and lookups
--        stay shared. The API applies the scope (backend/src/modules/access/scope.ts).
-- Every role except the super admin starts as `own`, and a new role defaults to it. A super admin
-- changes it in Admin → Roles (new permission `roles:manage`, super admin only).
--
-- The administrator role is renamed "Manager Operations". Its code stays `admin`.
SET search_path = app, public;

ALTER TABLE roles ADD COLUMN data_scope text NOT NULL DEFAULT 'own'
  CHECK (data_scope IN ('all', 'own'));
UPDATE roles SET data_scope = 'all' WHERE is_super;
-- A super admin sees everything, whatever is stored.
ALTER TABLE roles ADD CONSTRAINT roles_super_sees_all CHECK (NOT is_super OR data_scope = 'all');

-- Only this column may be changed by the application (Admin → Roles).
GRANT UPDATE (data_scope) ON roles TO hope_app;

UPDATE roles
SET label = 'Manager Operations',
    description = 'Runs day-to-day operations: users, lookups, announcements and the audit log. Sees the records they added unless their role is set to see all records.'
WHERE code = 'admin';

INSERT INTO permissions (code, description) VALUES
  ('roles:manage', 'Choose which records each role sees');
INSERT INTO role_permissions (role_code, permission)
SELECT code, 'roles:manage' FROM roles WHERE is_super;

-- Wording for the setting, served by GET /v1/lookups like every other label.
ALTER TABLE status_labels DROP CONSTRAINT status_labels_kind_check;
ALTER TABLE status_labels ADD CONSTRAINT status_labels_kind_check CHECK (kind IN (
  'payment_status', 'project_status', 'receipt_status', 'image_stage', 'import_status', 'activity',
  'audit_table', 'audit_action', 'timeline_event', 'security_event', 'anomaly_kind', 'anomaly_severity',
  'gender', 'payment_mode', 'data_scope'));
INSERT INTO status_labels (kind, code, label, tone, sort_order) VALUES
  ('data_scope', 'all', 'All records', 'primary', 0),
  ('data_scope', 'own', 'Own records', 'neutral', 1),
  ('audit_action', 'role_scope_changed', 'Role data visibility changed', 'warning', 64);
