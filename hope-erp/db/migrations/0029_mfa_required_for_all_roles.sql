-- Two-step verification for every role (owner's decision, 26–27 Nov 2026).
--
-- Until now only super admin, administrator and finance required an authenticator. Project
-- managers and viewers can read donors (names and contact details), donations and projects: a
-- stolen password there exposes the same personal data, read-only. Every role now requires it,
-- and a role added later requires it unless switched off deliberately.
--
-- Effect on existing users: at their next sign-in, a project manager or viewer without an
-- authenticator goes through the existing set-up screen (and receives recovery codes). A session
-- they already have is ended at its next refresh; the portal sends them to sign in.
SET search_path = app, public;

UPDATE roles SET mfa_required = true WHERE NOT mfa_required;
ALTER TABLE roles ALTER COLUMN mfa_required SET DEFAULT true;
