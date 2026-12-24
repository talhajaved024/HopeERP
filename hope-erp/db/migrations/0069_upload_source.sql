-- An upload gets its id from the server (security review, 24 Dec 2026). It used to be the last part of the address
-- the browser uploaded to, so a file taken back and sent again kept its id: a vendor could swap a photo after the
-- reviewer had opened it, and the approval then went to the other file.
--  * `source_key`: that address. Reporting the same upload twice still makes one. NULL: made before this migration.
SET search_path = app, public;

ALTER TABLE project_uploads ADD COLUMN source_key text UNIQUE CHECK (length(source_key) <= 300);
