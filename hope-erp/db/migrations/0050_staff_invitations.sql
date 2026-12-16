-- Staff accounts are created by invitation (owner's decision, 16 Dec 2026).
--
-- An administrator (any role with `users:manage`: the super admin and Manager Operations) enters
-- the name, email and role. The API emails a link; the person chooses their own password there
-- and goes straight on to two-step verification. Nobody types another person's password any more:
-- an administrator's "reset password" now emails a reset link too.
--
--   users.password_hash      NULL until the invitation is accepted. Such an account cannot sign in.
--   password_reset_tokens    gain `purpose`: 'reset' (forgot password, 30 minutes, or sent by an
--                            administrator) or 'invite' (1 hour). Either kind, once used, uses up
--                            every other outstanding token of the user.
SET search_path = app, public;

ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;

ALTER TABLE password_reset_tokens
  ADD COLUMN purpose text NOT NULL DEFAULT 'reset' CHECK (purpose IN ('reset', 'invite'));
CREATE INDEX password_reset_tokens_invite_idx ON password_reset_tokens (user_id, created_at DESC)
  WHERE purpose = 'invite';

INSERT INTO status_labels (kind, code, label, tone, sort_order) VALUES
  ('audit_action', 'user_invited', 'Staff member invited', 'neutral', 77),
  ('audit_action', 'user_invite_resent', 'Staff invitation sent again', 'neutral', 78),
  ('audit_action', 'auth_invite_accepted', 'Staff invitation accepted', 'neutral', 79),
  ('audit_action', 'user_password_reset_link_sent', 'Password reset email sent by an administrator', 'neutral', 80)
ON CONFLICT (kind, code) DO NOTHING;
