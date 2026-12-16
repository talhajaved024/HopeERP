-- Roles, permissions and every list the portal shows (payment methods, status labels) become
-- data. The portal holds no copies; it reads them through GET /v1/lookups.
--
--  * roles / permissions / role_permissions replace the user_role enum and the hardcoded matrix.
--    Permission codes still guard specific API routes, so code checks they exist at start-up.
--  * A new `super_admin` role (is_super) replaces app.super_users: hidden from everyone else,
--    may act in any user's portal, and is the only role that can grant or remove itself.
--  * payment_methods replaces the payment_method enum (payments.method references it).
--  * status_labels holds the label, tone and order of each workflow status. The status codes
--    themselves stay enums: triggers and money rules depend on them.
SET search_path = app, public;

-- ---------- Roles & permissions ----------------------------------------
CREATE TABLE roles (
  code         text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  label        text NOT NULL CHECK (length(label) BETWEEN 1 AND 60),
  description  text NOT NULL DEFAULT '',
  sort_order   smallint NOT NULL DEFAULT 0,
  mfa_required boolean NOT NULL DEFAULT false,
  is_super     boolean NOT NULL DEFAULT false
);

CREATE TABLE permissions (
  code        text PRIMARY KEY CHECK (code ~ '^[a-z]+:[a-z]+$'),
  description text NOT NULL DEFAULT ''
);

CREATE TABLE role_permissions (
  role_code  text NOT NULL REFERENCES roles (code) ON UPDATE CASCADE ON DELETE CASCADE,
  permission text NOT NULL REFERENCES permissions (code) ON UPDATE CASCADE ON DELETE CASCADE,
  PRIMARY KEY (role_code, permission)
);
CREATE INDEX role_permissions_permission_idx ON role_permissions (permission);

INSERT INTO roles (code, label, description, sort_order, mfa_required, is_super) VALUES
  ('super_admin', 'Super admin', 'Everything an administrator can do, plus acting in any user''s portal. Hidden from other users.', 0, true, true),
  ('admin', 'Administrator', 'Everything, including managing users and reading the audit log.', 1, true, false),
  ('finance', 'Finance', 'Donors, donations, payments, allocations and receipts.', 2, true, false),
  ('project_manager', 'Project manager', 'Projects and completion reports; can view donors and donations.', 3, false, false),
  ('viewer', 'Viewer', 'Read-only access to donors, donations and projects.', 4, false, false);

INSERT INTO permissions (code, description) VALUES
  ('donors:read', 'View donors, donations and payments'),
  ('donors:write', 'Add and edit donors'),
  ('donations:write', 'Record donations'),
  ('payments:write', 'Record payments'),
  ('payments:reverse', 'Reverse payments'),
  ('projects:read', 'View projects'),
  ('projects:write', 'Add and edit projects, beneficiaries and photos'),
  ('allocations:write', 'Allocate donations to projects'),
  ('receipts:issue', 'Issue and email receipts'),
  ('receipts:void', 'Void receipts'),
  ('reports:generate', 'Generate completion reports'),
  ('exports:run', 'Export lists to CSV / Excel'),
  ('users:manage', 'Manage staff accounts and import spreadsheets'),
  ('audit:read', 'Read the audit log');

-- The matrix of docs/02-backend.md §6; super_admin and admin hold every permission.
INSERT INTO role_permissions (role_code, permission)
SELECT r.code, p.code FROM roles r CROSS JOIN permissions p WHERE r.code IN ('super_admin', 'admin');
INSERT INTO role_permissions (role_code, permission) VALUES
  ('finance', 'donors:read'), ('finance', 'donors:write'), ('finance', 'donations:write'),
  ('finance', 'payments:write'), ('finance', 'payments:reverse'), ('finance', 'projects:read'),
  ('finance', 'allocations:write'), ('finance', 'receipts:issue'), ('finance', 'receipts:void'),
  ('finance', 'exports:run'),
  ('project_manager', 'donors:read'), ('project_manager', 'projects:read'),
  ('project_manager', 'projects:write'), ('project_manager', 'reports:generate'),
  ('project_manager', 'exports:run'),
  ('viewer', 'donors:read'), ('viewer', 'projects:read');

-- users.role: enum → text referencing roles. (The index is added CONCURRENTLY in 0008.)
ALTER TABLE users ALTER COLUMN role DROP DEFAULT;
ALTER TABLE users ALTER COLUMN role TYPE text USING role::text;
ALTER TABLE users ALTER COLUMN role SET DEFAULT 'viewer';
ALTER TABLE users ADD CONSTRAINT users_role_fkey FOREIGN KEY (role) REFERENCES roles (code) ON UPDATE CASCADE;
DROP TYPE user_role;

-- Designated super users become super admins; the designation table is no longer needed.
UPDATE users SET role = 'super_admin' WHERE id IN (SELECT user_id FROM super_users);
DROP TABLE super_users;

-- Only a super admin may grant or remove the super admin role — enforced here as well as in
-- the API. The one exception is bootstrapping: a system action (no app.user_id) while no
-- active super admin exists, which is how `npm run db:seed` creates the first one. Database
-- operators (any role other than hope_app: migrations, restores) are not restricted.
CREATE FUNCTION guard_super_role() RETURNS trigger LANGUAGE plpgsql
SET search_path = app, public AS $$
DECLARE
  actor uuid := NULLIF(current_setting('app.user_id', true), '')::uuid;
BEGIN
  IF current_user <> 'hope_app' THEN
    RETURN NEW;
  END IF;
  IF (TG_OP = 'INSERT' AND EXISTS (SELECT 1 FROM roles WHERE code = NEW.role AND is_super))
     OR (TG_OP = 'UPDATE' AND NEW.role IS DISTINCT FROM OLD.role
         AND EXISTS (SELECT 1 FROM roles WHERE code IN (NEW.role, OLD.role) AND is_super)) THEN
    IF NOT EXISTS (SELECT 1 FROM users u JOIN roles r ON r.code = u.role
                   WHERE u.id = actor AND u.is_active AND r.is_super)
       AND (actor IS NOT NULL
            OR EXISTS (SELECT 1 FROM users u JOIN roles r ON r.code = u.role WHERE r.is_super AND u.is_active)) THEN
      RAISE EXCEPTION 'Only a super admin can grant or remove the super admin role'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER users_guard_super_role BEFORE INSERT OR UPDATE OF role ON users
  FOR EACH ROW EXECUTE FUNCTION guard_super_role();

-- ---------- Payment methods --------------------------------------------
CREATE TABLE payment_methods (
  code       text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  label      text NOT NULL CHECK (length(label) BETWEEN 1 AND 60),
  sort_order smallint NOT NULL DEFAULT 0,
  is_active  boolean NOT NULL DEFAULT true
);
INSERT INTO payment_methods (code, label, sort_order) VALUES
  ('bank_transfer', 'Bank transfer', 0),
  ('card', 'Card', 1),
  ('cash', 'Cash', 2),
  ('cheque', 'Cheque', 3),
  ('online_gateway', 'Online gateway', 4),
  ('other', 'Other', 5);

-- payments.method: enum → text referencing payment_methods (index added CONCURRENTLY in 0009).
ALTER TABLE payments ALTER COLUMN method TYPE text USING method::text;
ALTER TABLE payments ADD CONSTRAINT payments_method_fkey
  FOREIGN KEY (method) REFERENCES payment_methods (code) ON UPDATE CASCADE NOT VALID;
ALTER TABLE payments VALIDATE CONSTRAINT payments_method_fkey;
DROP TYPE payment_method;

-- ---------- Status labels ----------------------------------------------
CREATE TABLE status_labels (
  kind       text NOT NULL CHECK (kind IN ('payment_status', 'project_status', 'receipt_status', 'image_stage', 'import_status', 'activity')),
  code       text NOT NULL CHECK (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  label      text NOT NULL CHECK (length(label) BETWEEN 1 AND 60),
  tone       text NOT NULL DEFAULT 'neutral' CHECK (tone IN ('neutral', 'info', 'success', 'warning', 'danger')),
  sort_order smallint NOT NULL DEFAULT 0,
  PRIMARY KEY (kind, code)
);
INSERT INTO status_labels (kind, code, label, tone, sort_order) VALUES
  ('payment_status', 'pending', 'Pending', 'warning', 0),
  ('payment_status', 'partially_paid', 'Partial', 'warning', 1),
  ('payment_status', 'paid', 'Paid', 'success', 2),
  ('payment_status', 'refunded', 'Refunded', 'danger', 3),
  ('payment_status', 'failed', 'Failed', 'danger', 4),
  ('project_status', 'planned', 'Planned', 'neutral', 0),
  ('project_status', 'funded', 'Funded', 'info', 1),
  ('project_status', 'in_progress', 'In progress', 'info', 2),
  ('project_status', 'completed', 'Completed', 'success', 3),
  ('project_status', 'cancelled', 'Cancelled', 'danger', 4),
  ('receipt_status', 'issued', 'Issued', 'success', 0),
  ('receipt_status', 'emailed', 'Emailed', 'success', 1),
  ('receipt_status', 'voided', 'Voided', 'danger', 2),
  ('image_stage', 'before', 'Before', 'neutral', 0),
  ('image_stage', 'during', 'During', 'info', 1),
  ('image_stage', 'after', 'After', 'success', 2),
  ('import_status', 'uploaded', 'Uploaded', 'neutral', 0),
  ('import_status', 'analysing', 'Analysing', 'info', 1),
  ('import_status', 'ready', 'Ready', 'info', 2),
  ('import_status', 'committing', 'Importing', 'info', 3),
  ('import_status', 'committed', 'Imported', 'success', 4),
  ('import_status', 'failed', 'Failed', 'danger', 5),
  ('activity', 'received', 'Received', 'success', 0),
  ('activity', 'allocated', 'Allocated', 'info', 1),
  ('activity', 'reversed', 'Reversed', 'danger', 2);

-- Read-only for the application: there is no screen that edits these lists yet.
GRANT SELECT ON roles, permissions, role_permissions, payment_methods, status_labels TO hope_app, hope_readonly;
