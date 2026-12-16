-- Replay protection for the two-step sign-in (security audit, finding M2; RFC 6238 §5.2).
--
--   totp_last_step  the 30-second time step of the last authenticator code accepted for the
--                   user. A code is accepted only for a LATER step, so a code that was already
--                   used (or an older one still inside the clock-drift window) is refused.
--   completed_at    when the user last completed the two-step step. A sign-in ticket issued
--                   before that moment is spent: one ticket can never open a second session.
--
-- Updated with one conditional statement per sign-in, so two requests racing with the same code
-- or ticket cannot both succeed. Its own table (not columns on users) so that sign-ins do not
-- rewrite the audited users row.
SET search_path = app, public;

CREATE TABLE mfa_guard (
  user_id        uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  totp_last_step bigint,
  completed_at   timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON mfa_guard TO hope_app;
GRANT SELECT ON mfa_guard TO hope_readonly;
