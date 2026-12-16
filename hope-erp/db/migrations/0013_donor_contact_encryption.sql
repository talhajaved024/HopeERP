-- Donor email and phone become encrypted at rest (step 1 of 3).
--
--   email_enc / phone_enc   AES-256-GCM ciphertext (iv | tag | data), written by the API with the
--                           field key that also protects beneficiary contacts and TOTP secrets.
--   email_hash / phone_hash HMAC-SHA256 "blind index" (key derived from the same field key) for
--                           exact lookups: duplicate email, import matching, search by a full
--                           email address or phone number.
--
-- Step 2 (`npm run db:encrypt-donor-contacts`) encrypts existing donors and clears the plain
-- columns; step 3 (0016) drops them and removes plain values from the audit history.
ALTER TABLE app.donors
  ADD COLUMN email_enc  bytea,
  ADD COLUMN email_hash bytea CHECK (octet_length(email_hash) = 32),
  ADD COLUMN phone_enc  bytea,
  ADD COLUMN phone_hash bytea CHECK (octet_length(phone_hash) = 32),
  ADD CONSTRAINT donors_email_sealed_ck CHECK ((email_enc IS NULL) = (email_hash IS NULL)),
  ADD CONSTRAINT donors_phone_sealed_ck CHECK ((phone_enc IS NULL) = (phone_hash IS NULL));
