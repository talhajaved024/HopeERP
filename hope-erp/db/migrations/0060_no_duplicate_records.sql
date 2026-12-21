-- Saved once (owner's decision, 21 Dec 2026).
--  * create_requests: the Idempotency-Key a project or vendor form was sent with. The same form sent
--    twice (double click, answer lost on a slow connection) gives one record. `request_hash` is keyed,
--    so it reveals nothing of what was typed. Donations and payments keep their own key columns.
--  * One vendor per phone number. `phone_hash` is the keyed lookup donors have; it is filled in by the
--    API, so it is NULL for a vendor saved by an earlier release until its number is changed.
SET search_path = app, public;

CREATE TABLE create_requests (
  idempotency_key  uuid PRIMARY KEY,
  kind             text NOT NULL CHECK (kind IN ('project', 'vendor')),
  user_id          uuid NOT NULL REFERENCES users (id),
  request_hash     bytea NOT NULL CHECK (octet_length(request_hash) = 32),
  record_id        uuid,                              -- set in the transaction that adds the record
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX create_requests_user_idx ON create_requests (user_id);
GRANT SELECT, INSERT, UPDATE ON create_requests TO hope_app;

ALTER TABLE vendors ADD COLUMN phone_hash bytea CHECK (octet_length(phone_hash) = 32);
CREATE UNIQUE INDEX vendors_phone_hash_uq ON vendors (phone_hash) WHERE phone_hash IS NOT NULL;
