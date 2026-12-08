-- =============================================================================
-- RestaurantOS — PostgreSQL Row-Level Security (RLS) Policies
-- Defense-in-depth multi-tenant isolation.
-- Fail-closed: if `app.current_tenant_id` is unset or empty, zero rows match.
-- =============================================================================

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO restaurantos_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO restaurantos_app;

-- Helper expression used in every policy:
-- tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid

DO $$
DECLARE
  tbl TEXT;
  tenant_tables TEXT[] := ARRAY[
    'restaurants',
    'outlets',
    'users',
    'user_outlet_roles',
    'refresh_tokens',
    'audit_logs',
    'idempotency_keys'
  ];
BEGIN
  FOREACH tbl IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I;', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_policy ON %I
         USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)
         WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid);',
      tbl
    );
  END LOOP;
END
$$;

-- Special case for `roles`: allows reading system template roles (tenant_id IS NULL)
-- OR roles belonging to the active tenant; writes are strictly scoped to active tenant.
ALTER TABLE roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE roles FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS roles_tenant_read_policy ON roles;
DROP POLICY IF EXISTS roles_tenant_write_policy ON roles;

CREATE POLICY roles_tenant_read_policy ON roles
  FOR SELECT
  USING (
    tenant_id IS NULL
    OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
  );

CREATE POLICY roles_tenant_write_policy ON roles
  FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);
