-- Security assessment of 1 December 2026.
--
-- SEC-003: a payment recorded on its own (POST /v1/donations/:id/payments) carries the key of the
-- form that sent it, so a retry of the same form returns the first payment instead of adding a
-- second one. NULL for payments recorded with their donation (that request has the donation's own
-- key), for imports, and for every payment recorded before this migration.
-- The unique index is built in 0042, without locking the table.
--
-- SEC-006: probe events no longer keep a copy of what was typed into the sign-in fields (it could
-- be a mistyped or pasted code, ticket or token). Rows written before this change are reduced to
-- the rule and the field, which is all that is recorded from now on.
SET search_path = app, public;

ALTER TABLE payments ADD COLUMN idempotency_key uuid;

UPDATE security_events
SET detail = split_part(detail, ':', 1)
WHERE kind = 'probe' AND detail LIKE '% in %:%';

UPDATE security_anomalies
SET details = jsonb_set(details, '{lastPayload}', to_jsonb(split_part(details ->> 'lastPayload', ':', 1)))
WHERE kind = 'injection_probe' AND details ->> 'lastPayload' LIKE '% in %:%';
