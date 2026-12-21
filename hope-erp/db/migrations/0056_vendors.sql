-- Vendors (owner's request, 21 Dec 2026): who carries out a project for the club.
--
--  * Only a role with `vendors:manage` (super admin, Manager Operations) opens vendor records: phone,
--    CNIC images and bank details. Other staff see a vendor's name and ID on projects, nothing more.
--    Donors never see any of it.
--  * Phone, account title and account number are encrypted like donor contacts (0013), so the audit
--    trigger only ever copies ciphertext. Images are private objects; the row holds their keys.
--  * Name and phone are required; the rest can be added later.
--  * A vendor is switched off, never deleted: projects keep the one they have.
--  * One optional vendor per project.
SET search_path = app, public;

CREATE SEQUENCE vendor_code_seq AS integer START 1;
CREATE FUNCTION next_vendor_code() RETURNS text LANGUAGE sql AS $$
  SELECT 'VN-' || lpad(nextval('app.vendor_code_seq')::text, 6, '0')
$$;

CREATE TABLE vendors (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_code         text NOT NULL UNIQUE CHECK (vendor_code ~ '^VN-[0-9]{6,}$'),
  name                text NOT NULL CHECK (length(name) BETWEEN 2 AND 160),
  phone_enc           bytea NOT NULL,
  bank_name           text CHECK (length(bank_name) <= 120),
  account_title_enc   bytea,
  account_number_enc  bytea,
  -- Storage key of the largest WebP variant of each image, as in project_images.
  photo_key           text,
  cnic_front_key      text,
  cnic_back_key       text,
  is_active           boolean NOT NULL DEFAULT true,
  created_by          uuid REFERENCES users (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX vendors_created_by_idx ON vendors (created_by);
CREATE INDEX vendors_list_idx ON vendors (created_at DESC, id DESC);
CREATE TRIGGER vendors_touch BEFORE UPDATE ON vendors FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER vendors_audit AFTER INSERT OR UPDATE OR DELETE ON vendors FOR EACH ROW EXECUTE FUNCTION audit_row();

ALTER TABLE projects ADD COLUMN vendor_id uuid REFERENCES vendors (id) ON DELETE RESTRICT;
CREATE INDEX projects_vendor_idx ON projects (vendor_id) WHERE vendor_id IS NOT NULL;

-- No DELETE, and nothing for hope_readonly.
GRANT SELECT, INSERT, UPDATE ON vendors TO hope_app;
GRANT USAGE ON SEQUENCE vendor_code_seq TO hope_app;

INSERT INTO permissions (code, description) VALUES
  ('vendors:manage', 'Add and edit vendors, and see their CNIC images and bank details');
INSERT INTO role_permissions (role_code, permission)
SELECT code, 'vendors:manage' FROM roles WHERE is_super OR code = 'admin';

INSERT INTO status_labels (kind, code, label, tone, sort_order) VALUES
  ('audit_table', 'vendors', 'Vendors', 'neutral', 15);
