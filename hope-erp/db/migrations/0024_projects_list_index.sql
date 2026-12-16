-- migrate:no-transaction
-- The projects list sorts by created_at, id (newest first).
CREATE INDEX CONCURRENTLY IF NOT EXISTS projects_list_idx ON app.projects (created_at DESC, id DESC);
