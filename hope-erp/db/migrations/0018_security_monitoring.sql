-- Security monitoring: what attackers try against the sign-in endpoints, what it adds up to,
-- and which addresses are blocked.
--
--   security_events     one row per suspicious event (repeats within a second are merged into
--                       one row with a count). Never holds a password. Kept 90 days.
--   security_anomalies  patterns detected from the events (one open row per kind + subject).
--   ip_blocks           addresses or networks refused by the API, automatically or by hand.
--
-- Only the new `security:manage` permission (held by super admins only) can see or act on them.
SET search_path = app, public;

INSERT INTO permissions (code, description) VALUES
  ('security:manage', 'See security anomalies and block or unblock addresses');
INSERT INTO role_permissions (role_code, permission)
SELECT code, 'security:manage' FROM roles WHERE is_super;

CREATE TABLE security_events (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  kind        text NOT NULL CHECK (kind ~ '^[a-z][a-z_]{1,39}$'),
  ip          inet,
  -- The account the request was aimed at, as typed (lower-cased, cleaned, truncated).
  target      text CHECK (length(target) <= 254),
  -- Hash of request traits (user agent, languages, client hints) to follow a client across IPs.
  fingerprint text CHECK (length(fingerprint) <= 64),
  method      text CHECK (length(method) <= 10),
  path        text CHECK (length(path) <= 200),
  user_agent  text CHECK (length(user_agent) <= 300),
  -- Why it was recorded: the rule that matched and a cleaned sample. Never a password.
  detail      text CHECK (length(detail) <= 300),
  count       integer NOT NULL DEFAULT 1 CHECK (count >= 1)
);
CREATE INDEX security_events_time_brin ON security_events USING brin (occurred_at);
CREATE INDEX security_events_ip_idx ON security_events (ip, occurred_at);
CREATE INDEX security_events_target_idx ON security_events (target, occurred_at) WHERE target IS NOT NULL;
CREATE INDEX security_events_fingerprint_idx ON security_events (fingerprint, occurred_at) WHERE fingerprint IS NOT NULL;

CREATE TABLE security_anomalies (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind         text NOT NULL CHECK (kind ~ '^[a-z][a-z_]{1,39}$'),
  severity     text NOT NULL CHECK (severity IN ('low', 'medium', 'high')),
  subject_type text NOT NULL CHECK (subject_type IN ('ip', 'network', 'account', 'fingerprint')),
  subject      text NOT NULL CHECK (length(subject) <= 254),
  first_seen   timestamptz NOT NULL DEFAULT now(),
  last_seen    timestamptz NOT NULL DEFAULT now(),
  event_count  integer NOT NULL DEFAULT 0,
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  resolved_at  timestamptz,
  resolved_by  uuid REFERENCES users (id),
  details      jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE UNIQUE INDEX security_anomalies_open_uq ON security_anomalies (kind, subject) WHERE status = 'open';
CREATE INDEX security_anomalies_last_seen_idx ON security_anomalies (last_seen DESC, id DESC);
CREATE INDEX security_anomalies_resolved_by_idx ON security_anomalies (resolved_by);

CREATE TABLE ip_blocks (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  network    cidr NOT NULL,
  reason     text NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
  anomaly_id uuid REFERENCES security_anomalies (id),
  -- NULL: blocked automatically by a detection rule.
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- NULL: until lifted by hand.
  expires_at timestamptz,
  lifted_at  timestamptz,
  lifted_by  uuid REFERENCES users (id),
  CHECK (expires_at IS NULL OR expires_at > created_at)
);
CREATE INDEX ip_blocks_active_idx ON ip_blocks (expires_at) WHERE lifted_at IS NULL;
CREATE INDEX ip_blocks_network_idx ON ip_blocks USING gist (network inet_ops);
CREATE INDEX ip_blocks_anomaly_idx ON ip_blocks (anomaly_id);
CREATE INDEX ip_blocks_created_by_idx ON ip_blocks (created_by);
CREATE INDEX ip_blocks_lifted_by_idx ON ip_blocks (lifted_by);

-- Events are deleted after 90 days by the API's maintenance job; anomalies and blocks are kept.
GRANT SELECT, INSERT, DELETE ON security_events TO hope_app;
GRANT SELECT, INSERT, UPDATE ON security_anomalies, ip_blocks TO hope_app;
GRANT SELECT ON security_events, security_anomalies, ip_blocks TO hope_readonly;

-- Labels for the Anomalies screen (served by GET /v1/lookups).
ALTER TABLE status_labels DROP CONSTRAINT status_labels_kind_check;
ALTER TABLE status_labels ADD CONSTRAINT status_labels_kind_check CHECK (kind IN (
  'payment_status', 'project_status', 'receipt_status', 'image_stage', 'import_status', 'activity',
  'audit_table', 'audit_action', 'timeline_event', 'security_event', 'anomaly_kind', 'anomaly_severity'));

INSERT INTO status_labels (kind, code, label, tone, sort_order) VALUES
  ('security_event', 'login_failed', 'Failed sign-in', 'warning', 0),
  ('security_event', 'account_locked', 'Account locked', 'danger', 1),
  ('security_event', 'mfa_failed', 'Wrong two-step code', 'warning', 2),
  ('security_event', 'rate_limited', 'Too many requests', 'warning', 3),
  ('security_event', 'probe', 'Attack payload', 'danger', 4),
  ('security_event', 'malformed', 'Malformed request', 'neutral', 5),
  ('security_event', 'origin_rejected', 'Foreign origin', 'danger', 6),
  ('security_event', 'csrf_rejected', 'Missing CSRF token', 'warning', 7),
  ('security_event', 'token_reuse', 'Stolen session reused', 'danger', 8),
  ('security_event', 'blocked_request', 'Blocked request', 'neutral', 9),

  ('anomaly_kind', 'injection_probe', 'Injection attempt', 'danger', 0),
  ('anomaly_kind', 'password_spraying', 'Password spraying', 'danger', 1),
  ('anomaly_kind', 'brute_force', 'Brute force', 'danger', 2),
  ('anomaly_kind', 'distributed_attack', 'Account attacked from many IPs', 'danger', 3),
  ('anomaly_kind', 'network_attack', 'Attack from one network', 'warning', 4),
  ('anomaly_kind', 'shared_fingerprint', 'Same client on many IPs', 'warning', 5),
  ('anomaly_kind', 'rate_limit_abuse', 'Request flooding', 'warning', 6),
  ('anomaly_kind', 'token_theft', 'Stolen session', 'danger', 7),
  ('anomaly_kind', 'cross_site', 'Cross-site requests', 'warning', 8),

  ('anomaly_severity', 'high', 'High', 'danger', 0),
  ('anomaly_severity', 'medium', 'Medium', 'warning', 1),
  ('anomaly_severity', 'low', 'Low', 'neutral', 2),

  ('audit_table', 'ip_blocks', 'Blocked addresses', 'neutral', 11),
  ('audit_table', 'security_anomalies', 'Anomalies', 'neutral', 12),
  ('audit_action', 'security_block_added', 'Address blocked', 'warning', 50),
  ('audit_action', 'security_block_lifted', 'Address unblocked', 'neutral', 51),
  ('audit_action', 'security_anomaly_resolved', 'Anomaly resolved', 'neutral', 52);
