-- A project type belongs to a project (owner's request, 21 Dec 2026): the project name is the
-- parent, its types are the children. The project form offers only the chosen project's types.
--
--  * `project_types.project_code` is NULL for a type nobody has linked yet. Such a type stays in
--    Admin → Lookups, to be linked there, and is not offered for any listed project.
--  * Two projects may each have a type with the same name, so names are unique per project.
--  * A project whose name has no types is saved without one (owner's decision), so
--    `projects.project_type` may be empty. Existing projects keep their wording.
SET search_path = app, public;

ALTER TABLE project_types
  ADD COLUMN project_code text REFERENCES project_names (code) ON UPDATE CASCADE;

-- The water types of the club's list belong to Water. Anything else is linked in Admin → Lookups.
UPDATE project_types SET project_code = 'water'
WHERE lower(label) LIKE 'water%' AND EXISTS (SELECT 1 FROM project_names WHERE code = 'water');

DROP INDEX project_types_label_uq;
-- Also the index of the foreign key.
CREATE UNIQUE INDEX project_types_project_label_uq ON project_types (project_code, lower(label)) NULLS NOT DISTINCT;

ALTER TABLE projects ALTER COLUMN project_type DROP NOT NULL;
