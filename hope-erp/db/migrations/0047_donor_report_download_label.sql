-- 0047: the audit label for a donor downloading a completed project's report (donors' copy).
-- Kept apart from 0046, which was already applied on the development database.
INSERT INTO app.status_labels (kind, code, label, tone, sort_order) VALUES
  ('audit_action', 'donor_report_downloaded', 'Donor downloaded a completion report', 'neutral', 76)
ON CONFLICT (kind, code) DO NOTHING;
