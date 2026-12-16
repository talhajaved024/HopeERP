CREATE TABLE app.super_users (
  user_id uuid PRIMARY KEY REFERENCES app.users(id)
);
-- Only database operators may designate a super user, including after a restore.
REVOKE ALL ON app.super_users FROM PUBLIC, hope_app;
GRANT SELECT ON app.super_users TO hope_app;

CREATE TABLE app.impersonations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES app.users(id),
  target_id uuid NOT NULL REFERENCES app.users(id),
  family_id uuid NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '15 minutes',
  ended_at timestamptz,
  CHECK (actor_id <> target_id)
);
CREATE INDEX impersonations_actor_idx ON app.impersonations(actor_id);
CREATE INDEX impersonations_target_idx ON app.impersonations(target_id);
GRANT SELECT, INSERT, UPDATE ON app.impersonations TO hope_app;
