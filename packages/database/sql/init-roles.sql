-- =============================================================================
-- RestaurantOS — Non-Superuser Application Role Setup
-- CRITICAL: PostgreSQL superusers bypass Row-Level Security (RLS).
-- The runtime NestJS API MUST connect as `restaurantos_app` (NOBYPASSRLS).
-- Migrations run as `restaurantos_admin`.
-- =============================================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'restaurantos_app') THEN
    CREATE ROLE restaurantos_app LOGIN PASSWORD 'changeme_app_local_only' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO restaurantos_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO restaurantos_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO restaurantos_app;
