-- Project managers add and update donors, donations, payments, projects and reports, and never
-- remove anything (owner's rule, 21 Dec 2026).
--
-- Removing was part of the "write" permissions. It is now a permission of its own, so a role can
-- add and edit without being able to remove:
--   records:remove     donors, beneficiaries, project photos, photos and videos shared with a donor
--                      (needed as well as the write permission of the record);
--   allocations:reduce lowering an existing allocation, which takes money away from a project.
-- Super admin, Manager Operations and Finance keep everything they could do before.
-- Project managers lose the removal of project photos and beneficiaries, which they had.
-- Reversing payments and issuing or voiding receipts are unchanged: not for project managers.
SET search_path = app, public;

INSERT INTO permissions (code, description) VALUES
  ('records:remove', 'Remove donors, beneficiaries, photos and videos'),
  ('allocations:reduce', 'Lower an allocation (take money away from a project)');

INSERT INTO role_permissions (role_code, permission)
SELECT r.code, p.code
FROM roles r CROSS JOIN (VALUES ('records:remove'), ('allocations:reduce')) AS p (code)
WHERE r.is_super OR r.code IN ('admin', 'finance');

INSERT INTO role_permissions (role_code, permission) VALUES
  ('project_manager', 'donors:write'),
  ('project_manager', 'donations:write'),
  ('project_manager', 'payments:write'),
  ('project_manager', 'allocations:write')
ON CONFLICT DO NOTHING;

UPDATE permissions SET description = 'Record payments and correct their date, Paid Via and Transaction ID'
WHERE code = 'payments:write';
UPDATE permissions SET description = 'Record and edit donations' WHERE code = 'donations:write';

UPDATE roles
SET description = 'Adds and updates donors, donations, payments, projects and completion reports, and assigns donations to projects. Cannot remove records, reverse payments or issue receipts.'
WHERE code = 'project_manager';
