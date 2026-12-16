-- The dashboard colours the project pipeline by tone, so each project status needs its own:
-- planned neutral · funded info · in progress warning · completed success · cancelled danger.
UPDATE app.status_labels SET tone = 'warning' WHERE kind = 'project_status' AND code = 'in_progress';
