-- New donation: Project, then Project Type, then (optionally) the project itself (owner, 21 Dec 2026).
-- The donation remembers the project name and type it was given for, so it can be attached to one
-- of those projects later. Money is still allocated only through donation_allocations.
SET search_path = app, public;

ALTER TABLE donations
  ADD COLUMN project_name_code text REFERENCES project_names (code) ON UPDATE CASCADE,
  ADD COLUMN project_type_code text REFERENCES project_types (code) ON UPDATE CASCADE,
  ADD CONSTRAINT donations_type_needs_project CHECK (project_type_code IS NULL OR project_name_code IS NOT NULL);
CREATE INDEX donations_project_name_idx ON donations (project_name_code) WHERE project_name_code IS NOT NULL;
CREATE INDEX donations_project_type_idx ON donations (project_type_code) WHERE project_type_code IS NOT NULL;
