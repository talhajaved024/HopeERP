-- =====================================================================
-- HOPE Club ERP  |  migration 0003_dashboard_refresh
--   The dashboard reads mv_dashboard_monthly (docs/03-database.md §5), which a worker refreshes
--   every 10 minutes. REFRESH needs ownership of the view, and the application role (hope_app)
--   owns nothing — so the refresh is wrapped in a SECURITY DEFINER function that hope_app may
--   only EXECUTE. A one-row table records when the view was last refreshed ("as of").
-- =====================================================================
SET search_path = app, public;

CREATE TABLE dashboard_refreshes (
  singleton    boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  refreshed_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO dashboard_refreshes DEFAULT VALUES;

CREATE FUNCTION refresh_dashboard() RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public AS $$
DECLARE v_at timestamptz := clock_timestamp();
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY app.mv_dashboard_monthly;
  UPDATE app.dashboard_refreshes SET refreshed_at = v_at;
  RETURN v_at;
END $$;

REVOKE ALL ON FUNCTION refresh_dashboard() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION refresh_dashboard() TO hope_app;
GRANT SELECT ON dashboard_refreshes TO hope_app, hope_readonly;
