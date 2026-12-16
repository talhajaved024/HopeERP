-- In-app notifications (the bell in the portal's top bar).
--
--   notification_kinds       what can be notified, its wording/tone, and the permission a reader
--                            must hold to see it (checked again on every read).
--   role_notification_kinds  which roles receive which kinds. Data, not code: a role is switched
--                            on or off by inserting or deleting a row.
--   notifications            one row per event (never one per recipient), written in the same
--                            transaction as the change it reports. Kept 90 days.
--   notification_reads       per-user "read" marks; notification_cursors: "mark all read".
--
-- A new row wakes the API's live stream through pg_notify, which Postgres delivers only when the
-- transaction commits: a rolled-back change never produces a notification. The NOTIFY payload
-- holds ids only (no names, amounts or addresses).
SET search_path = app, public;

CREATE TABLE notification_kinds (
  code       text PRIMARY KEY CHECK (code ~ '^[a-z][a-z_]{1,39}$'),
  label      text NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  tone       text NOT NULL DEFAULT 'neutral'
             CHECK (tone IN ('neutral', 'primary', 'info', 'success', 'warning', 'danger')),
  permission text NOT NULL REFERENCES permissions (code) ON UPDATE CASCADE,
  sort_order integer NOT NULL DEFAULT 0
);
CREATE INDEX notification_kinds_permission_idx ON notification_kinds (permission);

CREATE TABLE role_notification_kinds (
  role_code text NOT NULL REFERENCES roles (code) ON UPDATE CASCADE ON DELETE CASCADE,
  kind_code text NOT NULL REFERENCES notification_kinds (code) ON UPDATE CASCADE ON DELETE CASCADE,
  PRIMARY KEY (role_code, kind_code)
);
CREATE INDEX role_notification_kinds_kind_idx ON role_notification_kinds (kind_code);

CREATE TABLE notifications (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind        text NOT NULL REFERENCES notification_kinds (code) ON UPDATE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  -- Who caused it (NULL: the system, e.g. the security monitor). Never shown for a super admin
  -- to anyone else, and nobody is notified of their own actions.
  actor_id    uuid REFERENCES users (id),
  entity_type text CHECK (entity_type IN ('donor', 'donation', 'payment', 'project', 'import', 'anomaly')),
  entity_id   uuid,
  -- A few display fields (names, amounts, counts). Never donor e-mail or phone numbers.
  summary     jsonb NOT NULL DEFAULT '{}'::jsonb
              CHECK (jsonb_typeof(summary) = 'object' AND pg_column_size(summary) <= 2048),
  CHECK ((entity_type IS NULL) = (entity_id IS NULL))
);
CREATE INDEX notifications_kind_idx ON notifications (kind, id DESC);
CREATE INDEX notifications_created_brin ON notifications USING brin (created_at);
CREATE INDEX notifications_actor_idx ON notifications (actor_id);

CREATE TABLE notification_reads (
  user_id         uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  notification_id bigint NOT NULL REFERENCES notifications (id) ON DELETE CASCADE,
  read_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, notification_id)
);
CREATE INDEX notification_reads_notification_idx ON notification_reads (notification_id);

CREATE TABLE notification_cursors (
  user_id      uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  -- Everything up to and including this id counts as read ("Mark all read").
  read_through bigint NOT NULL DEFAULT 0,
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION notify_notification() RETURNS trigger LANGUAGE plpgsql
SET search_path = app, public AS $$
BEGIN
  PERFORM pg_notify('hope_notifications',
    json_build_object('id', NEW.id::text, 'kind', NEW.kind, 'actor', NEW.actor_id)::text);
  RETURN NULL;
END $$;
CREATE TRIGGER notifications_notify AFTER INSERT ON notifications
FOR EACH ROW EXECUTE FUNCTION notify_notification();

GRANT SELECT ON notification_kinds, role_notification_kinds TO hope_app, hope_readonly;
GRANT SELECT, INSERT, DELETE ON notifications TO hope_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON notification_reads, notification_cursors TO hope_app;
GRANT SELECT ON notifications TO hope_readonly;

INSERT INTO notification_kinds (code, label, tone, permission, sort_order) VALUES
  ('donor_created', 'New donor', 'primary', 'donors:read', 0),
  ('donation_created', 'New donation', 'success', 'donors:read', 1),
  ('payment_recorded', 'Payment received', 'success', 'donors:read', 2),
  ('project_created', 'New project', 'info', 'projects:read', 3),
  ('import_committed', 'Spreadsheet imported', 'primary', 'donors:read', 4),
  ('anomaly_detected', 'Security anomaly', 'danger', 'security:manage', 5);

-- Super admins receive everything; administrators everything their permissions allow (the
-- anomaly kind needs security:manage, so it is filtered out for them even if granted here).
INSERT INTO role_notification_kinds (role_code, kind_code)
SELECT r.code, k.code
FROM roles r CROSS JOIN notification_kinds k
WHERE r.is_super OR (r.code = 'admin' AND k.code <> 'anomaly_detected');
