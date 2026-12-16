-- The last lists the portal held in code move into app.status_labels (served by GET /v1/lookups):
--   audit_table    tables shown in the audit log filter
--   audit_action   audit log actions (codes are the lower-cased action names)
--   timeline_event kinds of entries on a donor's timeline
-- and import_status gets the wording the import screen shows. A `primary` tone is added.
SET search_path = app, public;

ALTER TABLE status_labels DROP CONSTRAINT status_labels_kind_check;
ALTER TABLE status_labels ADD CONSTRAINT status_labels_kind_check CHECK (kind IN (
  'payment_status', 'project_status', 'receipt_status', 'image_stage', 'import_status', 'activity',
  'audit_table', 'audit_action', 'timeline_event'));
ALTER TABLE status_labels DROP CONSTRAINT status_labels_tone_check;
ALTER TABLE status_labels ADD CONSTRAINT status_labels_tone_check
  CHECK (tone IN ('neutral', 'primary', 'info', 'success', 'warning', 'danger'));

UPDATE status_labels SET label = v.label
FROM (VALUES ('uploaded', 'Waiting to be checked'), ('analysing', 'Checking the rows'), ('ready', 'Ready to review'),
             ('committing', 'Importing'), ('committed', 'Imported'), ('failed', 'Failed')) AS v(code, label)
WHERE status_labels.kind = 'import_status' AND status_labels.code = v.code;

INSERT INTO status_labels (kind, code, label, tone, sort_order) VALUES
  ('audit_table', 'donors', 'Donors', 'neutral', 0),
  ('audit_table', 'donations', 'Donations', 'neutral', 1),
  ('audit_table', 'payments', 'Payments', 'neutral', 2),
  ('audit_table', 'projects', 'Projects', 'neutral', 3),
  ('audit_table', 'donation_allocations', 'Allocations', 'neutral', 4),
  ('audit_table', 'receipts', 'Receipts', 'neutral', 5),
  ('audit_table', 'completion_reports', 'Completion reports', 'neutral', 6),
  ('audit_table', 'beneficiaries', 'Beneficiaries', 'neutral', 7),
  ('audit_table', 'project_images', 'Project photos', 'neutral', 8),
  ('audit_table', 'users', 'Users', 'neutral', 9),
  ('audit_table', 'impersonations', 'Impersonations', 'neutral', 10),

  ('audit_action', 'insert', 'Created', 'success', 0),
  ('audit_action', 'update', 'Changed', 'info', 1),
  ('audit_action', 'delete', 'Deleted', 'danger', 2),
  ('audit_action', 'view', 'Viewed', 'neutral', 3),
  ('audit_action', 'download', 'Downloaded', 'neutral', 4),
  ('audit_action', 'export_run', 'Exported', 'neutral', 5),
  ('audit_action', 'import', 'Imported', 'info', 6),
  ('audit_action', 'import_uploaded', 'Import uploaded', 'neutral', 7),
  ('audit_action', 'import_committed', 'Import committed', 'info', 8),
  ('audit_action', 'payment_reversed', 'Payment reversed', 'danger', 9),
  ('audit_action', 'beneficiary_deleted', 'Beneficiary removed', 'danger', 10),
  ('audit_action', 'project_image_deleted', 'Photo removed', 'danger', 11),
  ('audit_action', 'encrypt', 'Encrypted', 'neutral', 12),
  ('audit_action', 'auth_login', 'Signed in', 'neutral', 20),
  ('audit_action', 'auth_login_failed', 'Sign-in failed', 'danger', 21),
  ('audit_action', 'auth_mfa_enrolled', 'Two-step set up', 'neutral', 22),
  ('audit_action', 'auth_mfa_failed', 'Two-step code failed', 'danger', 23),
  ('audit_action', 'auth_refresh_reuse', 'Stolen session blocked', 'danger', 24),
  ('audit_action', 'auth_logout', 'Signed out', 'neutral', 25),
  ('audit_action', 'auth_logout_all', 'Signed out everywhere', 'neutral', 26),
  ('audit_action', 'auth_session_revoked', 'Session revoked', 'neutral', 27),
  ('audit_action', 'auth_password_reset_requested', 'Password reset requested', 'neutral', 28),
  ('audit_action', 'auth_password_reset', 'Password reset', 'neutral', 29),
  ('audit_action', 'auth_password_changed', 'Password changed', 'neutral', 30),
  ('audit_action', 'auth_password_change_failed', 'Password change failed', 'danger', 31),
  ('audit_action', 'user_password_reset_by_admin', 'Password reset by admin', 'warning', 40),
  ('audit_action', 'user_mfa_reset', 'Two-step reset', 'warning', 41),
  ('audit_action', 'user_sessions_revoked', 'Sessions revoked', 'warning', 42),
  ('audit_action', 'impersonation_started', 'Impersonation started', 'warning', 43),
  ('audit_action', 'impersonation_ended', 'Impersonation ended', 'neutral', 44),

  ('timeline_event', 'donation', 'Donation', 'primary', 0),
  ('timeline_event', 'payment', 'Payment', 'success', 1),
  ('timeline_event', 'receipt', 'Receipt', 'neutral', 2),
  ('timeline_event', 'allocation', 'Allocation', 'info', 3);
