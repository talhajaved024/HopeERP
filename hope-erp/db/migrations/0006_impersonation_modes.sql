-- Impersonation modes: a designated super user may act (read and write) as any active user;
-- any other administrator may only view, and only non-administrators. Fixed when the view starts.
ALTER TABLE app.impersonations ADD COLUMN can_write boolean NOT NULL DEFAULT false;

-- Writes made during a super user's view are recorded under the super user (actor_id), with the
-- viewed user here. The API sets `app.on_behalf_of` transaction-locally next to `app.user_id`,
-- so both the row trigger and explicit audit entries pick it up without listing the column.
-- current_setting() is stable, so existing rows get NULL without a table rewrite.
ALTER TABLE app.audit_log
  ADD COLUMN on_behalf_of uuid DEFAULT NULLIF(current_setting('app.on_behalf_of', true), '')::uuid;
