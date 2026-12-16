-- Receipts sent to the donor on WhatsApp (owner's request, 16 Dec 2026), through the club's
-- "Whatix" sending service. Always to the phone number on the donor's record.
-- `whatsapp_sent_at`: the last time WhatsApp accepted the receipt. It does not change the
-- receipt's status (issued → emailed is about email). Each send is also an audit entry
-- (receipt_whatsapp_sent) with the masked number, who sent it and Whatix's message id.
SET search_path = app, public;

ALTER TABLE receipts ADD COLUMN whatsapp_sent_at timestamptz;

INSERT INTO status_labels (kind, code, label, tone, sort_order) VALUES
  ('audit_action', 'receipt_whatsapp_sent', 'Receipt sent on WhatsApp', 'neutral', 81)
ON CONFLICT (kind, code) DO NOTHING;
