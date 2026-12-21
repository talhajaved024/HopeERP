-- Project managers issue receipts to their donors (owner's request, 21 Dec 2026).
-- `receipts:issue` covers issuing, previewing, downloading, emailing and sending on WhatsApp, for
-- the donations the role's data scope lets them see (their own, by default).
-- Voiding a receipt (`receipts:void`) is not granted: project managers remove nothing.
SET search_path = app, public;

INSERT INTO role_permissions (role_code, permission) VALUES ('project_manager', 'receipts:issue')
ON CONFLICT DO NOTHING;

UPDATE roles
SET description = 'Adds and updates donors, donations, payments, projects and completion reports, assigns donations to projects and issues receipts. Cannot remove records, reverse payments or void receipts.'
WHERE code = 'project_manager';
