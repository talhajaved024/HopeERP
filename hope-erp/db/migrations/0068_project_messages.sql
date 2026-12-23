-- A project's approved photos, videos and completion report go to its donors on WhatsApp (owner's request, 23 Dec 2026).
--  * `project_messages`: one send, as staff made it. `project_message_recipients`: one WhatsApp message per donor.
--  * The worker takes the recipients one by one, because the sending service limits how many people a number may message.
--  * A recipient's id is the service's Idempotency-Key: asked again with it, the service never sends twice.
SET search_path = app, public;

CREATE TABLE project_messages (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id       uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  idempotency_key  uuid NOT NULL UNIQUE,
  kind             text NOT NULL CHECK (kind IN ('media', 'report')),
  message          text NOT NULL CHECK (length(message) <= 1000),     -- may hold {name}
  whatsapp_from    text NOT NULL CHECK (length(whatsapp_from) BETWEEN 1 AND 100),
  report_no        text,
  created_by       uuid NOT NULL REFERENCES users (id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'report') = (report_no IS NOT NULL))
);
CREATE INDEX project_messages_project_idx ON project_messages (project_id, created_at DESC);
CREATE INDEX project_messages_created_by_idx ON project_messages (created_by);

-- The files of a media send, in order. A photo or video deleted from the project meanwhile leaves its row with
-- neither id: what is still waiting is then not sent.
CREATE TABLE project_message_files (
  message_id  uuid NOT NULL REFERENCES project_messages (id) ON DELETE CASCADE,
  position    smallint NOT NULL CHECK (position BETWEEN 0 AND 9),
  image_id    uuid REFERENCES project_images (id) ON DELETE SET NULL,
  video_id    uuid REFERENCES project_videos (id) ON DELETE SET NULL,
  PRIMARY KEY (message_id, position),
  CHECK (image_id IS NULL OR video_id IS NULL)
);
CREATE INDEX project_message_files_image_idx ON project_message_files (image_id);
CREATE INDEX project_message_files_video_idx ON project_message_files (video_id);

CREATE TABLE project_message_recipients (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id       uuid NOT NULL REFERENCES project_messages (id) ON DELETE CASCADE,
  donor_id         uuid NOT NULL REFERENCES donors (id),
  -- partial: some of the files arrived. unconfirmed: it may or may not have arrived.
  status           text NOT NULL DEFAULT 'waiting'
                   CHECK (status IN ('waiting', 'sending', 'sent', 'partial', 'unconfirmed', 'failed', 'cancelled')),
  detail           text CHECK (length(detail) <= 500),                -- why it waits, or failed
  attempts         smallint NOT NULL DEFAULT 0,                       -- tries without an answer
  next_attempt_at  timestamptz NOT NULL DEFAULT now(),
  service_id       text,                                              -- the sending service's id of the message
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (message_id, donor_id)
);
CREATE INDEX project_message_recipients_due_idx ON project_message_recipients (next_attempt_at) WHERE status IN ('waiting', 'sending');
CREATE INDEX project_message_recipients_donor_idx ON project_message_recipients (donor_id);

-- No row triggers: working states change many times. The API writes named audit entries.
GRANT SELECT, INSERT ON project_messages, project_message_files TO hope_app;
-- "SET NULL" above runs as the table's owner; the API itself never changes a file row.
GRANT SELECT, INSERT, UPDATE ON project_message_recipients TO hope_app;
GRANT SELECT ON project_messages, project_message_files, project_message_recipients TO hope_readonly;

INSERT INTO permissions (code, description) VALUES
  ('projects:message', 'Send a project''s photos, videos and completion report to its donors on WhatsApp');
INSERT INTO role_permissions (role_code, permission)
SELECT code, 'projects:message' FROM roles WHERE is_super OR code IN ('admin', 'assistant_manager', 'project_manager');

ALTER TABLE status_labels DROP CONSTRAINT status_labels_kind_check;
ALTER TABLE status_labels ADD CONSTRAINT status_labels_kind_check CHECK (kind IN (
  'payment_status', 'project_status', 'receipt_status', 'image_stage', 'import_status', 'activity',
  'audit_table', 'audit_action', 'timeline_event', 'security_event', 'anomaly_kind', 'anomaly_severity',
  'gender', 'payment_mode', 'data_scope', 'portal_access', 'donor_link_status', 'donor_journey_step',
  'submission_status', 'review_status', 'message_status'));
INSERT INTO status_labels (kind, code, label, tone, sort_order) VALUES
  ('message_status', 'waiting', 'Waiting', 'neutral', 0),
  ('message_status', 'sending', 'Sending', 'info', 1),
  ('message_status', 'sent', 'Sent', 'success', 2),
  ('message_status', 'partial', 'Partly sent', 'warning', 3),
  ('message_status', 'unconfirmed', 'Not sure it arrived', 'warning', 4),
  ('message_status', 'failed', 'Not sent', 'danger', 5),
  ('message_status', 'cancelled', 'Cancelled', 'neutral', 6),
  ('audit_table', 'project_messages', 'WhatsApp messages to donors', 'neutral', 23),
  ('audit_action', 'project_message_created', 'WhatsApp sent to project donors', 'info', 102),
  ('audit_action', 'project_message_cancelled', 'WhatsApp to project donors cancelled', 'warning', 103)
ON CONFLICT (kind, code) DO NOTHING;
