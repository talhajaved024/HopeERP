-- The club now has more than one WhatsApp sending number (owner's request, 23 Dec 2026): staff choose
-- which one a receipt goes out from. `whatsapp_from` is the sending service's id of the number used for
-- the last send ("HOPE_OPERATIONS"); NULL = the service's default number, as every send before this.
SET search_path = app, public;

ALTER TABLE receipts ADD COLUMN whatsapp_from text CHECK (length(whatsapp_from) BETWEEN 1 AND 100);
