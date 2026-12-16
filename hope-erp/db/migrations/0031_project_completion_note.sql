-- Checks before a project moves on (owner's rules, 29 Nov 2026). The API enforces them when the
-- status changes:
--   funded       needs an estimated cost, and allocations that reach it
--   in_progress  needs at least one allocation
--   completed    needs an estimated cost and at least one allocation; when the allocations are
--                less than the estimated cost, the person completing it must say why
--
-- completion_note holds that reason, so it stays with the project and is shown on its page. It is
-- NULL for a project completed with its full estimated cost allocated. The moment itself is also
-- an audit entry (PROJECT_COMPLETED_UNDERFUNDED) carrying the figures at that time.
SET search_path = app, public;

ALTER TABLE projects
  ADD COLUMN completion_note text CHECK (completion_note IS NULL OR length(completion_note) BETWEEN 10 AND 1000);

INSERT INTO status_labels (kind, code, label, tone, sort_order) VALUES
  ('audit_action', 'project_completed_underfunded', 'Project completed below its estimate', 'warning', 61);
