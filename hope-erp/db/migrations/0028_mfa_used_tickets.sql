-- Replay protection for the two-step sign-in, continued (security audit, finding M2).
--
-- mfa_used_tickets: the id (jti) of every sign-in ticket that completed a two-step sign-in. A
-- ticket is single-use: presenting it again fails, however soon. Tickets expire after 5 minutes,
-- so rows older than that are deleted as new ones are written (auth/repository.ts `claimMfa`).
-- A second sign-in started in parallel (another tab or device) has its own ticket and still works.
--
-- With this table, mfa_guard.completed_at (0027) is no longer used to refuse tickets; it only
-- records when the user last completed the two-step step.
SET search_path = app, public;

CREATE TABLE mfa_used_tickets (
  jti     uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  used_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mfa_used_tickets_used_at_idx ON mfa_used_tickets (used_at);
CREATE INDEX mfa_used_tickets_user_idx ON mfa_used_tickets (user_id);

GRANT SELECT, INSERT, DELETE ON mfa_used_tickets TO hope_app;
