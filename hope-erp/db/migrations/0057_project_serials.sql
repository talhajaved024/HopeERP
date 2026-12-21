-- Project serials in the club's own format (owner's decision, 21 Dec 2026), as kept in Excel:
--
--   FH01178-026   F, series H, 01 donor, 178th of the series, year 2026
--
--  * Series H (H-Full, H-Half), M (M-Full, M-Half) and S (Solar) each have their own running number,
--    which never restarts and never changes for a project.
--  * The donor count starts at 00 and follows the donors whose donations are allocated to the
--    project. The trigger below rewrites `project_code`, so every reader sees the current serial.
--  * `last_number` is NULL until an administrator enters the last number used in Excel; no serial of
--    that series is given before that.
--  * Types without a series, projects without a type and existing projects keep HP-YYYY-NNNN.
--  * Series, number and year are kept apart from the text, so another format (see
--    hope-erp/docs/project-serials.md) needs no renumbering.
SET search_path = app, public;

CREATE TABLE project_series (
  code         text PRIMARY KEY CHECK (code ~ '^[A-Z]$'),
  sort_order   smallint NOT NULL DEFAULT 0,
  last_number  integer CHECK (last_number BETWEEN 0 AND 999999),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER project_series_touch BEFORE UPDATE ON project_series FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
INSERT INTO project_series (code, sort_order) VALUES ('H', 0), ('M', 1), ('S', 2);
GRANT SELECT, UPDATE ON project_series TO hope_app;
GRANT SELECT ON project_series TO hope_readonly;

-- ---------- Project types --------------------------------------------
ALTER TABLE project_types ADD COLUMN serial_series text REFERENCES project_series (code);
CREATE INDEX project_types_serial_series_idx ON project_types (serial_series) WHERE serial_series IS NOT NULL;

-- The owner's five types. Missing ones are added without a project ("Not linked yet" in Lookups).
WITH wanted (code, label, series, n) AS (
  VALUES ('h_full', 'H-Full', 'H', 1), ('h_half', 'H-Half', 'H', 2), ('m_full', 'M-Full', 'M', 3), ('m_half', 'M-Half', 'M', 4), ('solar', 'Solar', 'S', 5)
), known AS (
  UPDATE project_types t SET serial_series = w.series FROM wanted w
  WHERE regexp_replace(lower(t.label), '[ -]', '', 'g') = regexp_replace(lower(w.label), '[ -]', '', 'g')
  RETURNING w.code
)
INSERT INTO project_types (code, label, sort_order, serial_series)
SELECT w.code, w.label, w.n, w.series FROM wanted w WHERE w.code NOT IN (SELECT code FROM known)
ON CONFLICT DO NOTHING;

-- ---------- Projects --------------------------------------------------
ALTER TABLE projects
  ADD COLUMN serial_series text REFERENCES project_series (code),
  ADD COLUMN serial_no     integer CHECK (serial_no > 0),
  ADD COLUMN serial_year   smallint,
  ADD CONSTRAINT projects_serial_complete CHECK (num_nonnulls(serial_series, serial_no, serial_year) IN (0, 3));
CREATE UNIQUE INDEX projects_serial_uq ON projects (serial_series, serial_no);

-- The text alone is not unique for serials: 10 donors on number 1178 and 101 donors on number 178
-- both read FH101178. Series and number identify the project; HP codes stay unique as before.
ALTER TABLE projects DROP CONSTRAINT projects_project_code_key;
CREATE UNIQUE INDEX projects_plain_code_uq ON projects (project_code) WHERE serial_series IS NULL;

CREATE FUNCTION project_serial(p_series text, p_donors integer, p_no integer, p_year integer)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT 'F' || p_series
      || lpad(p_donors::text, greatest(2, length(p_donors::text)), '0')
      || lpad(p_no::text, greatest(3, length(p_no::text)), '0')
      || '-0' || lpad((p_year % 100)::text, 2, '0')
$$;

CREATE FUNCTION refresh_project_serial(p_project uuid) RETURNS void LANGUAGE plpgsql
SET search_path = app, public AS $$
DECLARE v_donors integer;
BEGIN
  -- Locked before counting: of two donors attached at the same moment, the second counts both.
  PERFORM 1 FROM projects WHERE id = p_project AND serial_series IS NOT NULL FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT count(DISTINCT d.donor_id) INTO v_donors
  FROM donation_allocations a JOIN donations d ON d.id = a.donation_id WHERE a.project_id = p_project;
  UPDATE projects SET project_code = project_serial(serial_series, v_donors, serial_no, serial_year)
  WHERE id = p_project AND project_code IS DISTINCT FROM project_serial(serial_series, v_donors, serial_no, serial_year);
END $$;

CREATE FUNCTION allocations_project_serial() RETURNS trigger LANGUAGE plpgsql
SET search_path = app, public AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM refresh_project_serial(OLD.project_id); END IF;
  IF TG_OP <> 'DELETE' THEN PERFORM refresh_project_serial(NEW.project_id); END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER allocations_project_serial AFTER INSERT OR DELETE OR UPDATE OF donation_id, project_id ON donation_allocations
  FOR EACH ROW EXECUTE FUNCTION allocations_project_serial();

INSERT INTO status_labels (kind, code, label, tone, sort_order) VALUES
  ('audit_table', 'project_series', 'Project serials', 'neutral', 16),
  ('audit_action', 'project_series_set', 'Project serial number set', 'warning', 80);
