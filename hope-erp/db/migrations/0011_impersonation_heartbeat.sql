-- Every impersonation gets an end time and a reason, however it ends:
--   ended   — "End impersonation" was clicked                 (ended_at = that moment)
--   closed  — the tab stopped checking in (closed, crashed)    (ended_at = last_seen_at)
--   expired — the 15-minute limit was reached                  (ended_at = expires_at)
--   revoked — the administrator's session or rights, or the viewed account, changed
-- The open tab checks in every minute and every request through the view refreshes
-- last_seen_at; a maintenance job records the end of views that stopped.
ALTER TABLE app.impersonations
  ADD COLUMN last_seen_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN end_reason text CHECK (end_reason IN ('ended', 'closed', 'expired', 'revoked'));
UPDATE app.impersonations SET end_reason = 'ended' WHERE ended_at IS NOT NULL;
ALTER TABLE app.impersonations
  ADD CONSTRAINT impersonations_end_reason_ck CHECK ((ended_at IS NULL) = (end_reason IS NULL));
