-- Profile picture of a staff account: a 256 px WebP the API made from the uploaded image
-- (at most 5 MB). Stored privately; the API hands out short-lived signed URLs.
ALTER TABLE app.users ADD COLUMN avatar_key text
  CHECK (avatar_key ~ '^avatars/[0-9a-f-]{36}/[0-9a-f-]{36}\.webp$');
