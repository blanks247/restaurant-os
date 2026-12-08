-- =============================================================================
-- RestaurantOS — PostgreSQL Row-Level Security (RLS) & Narrow Auth Lookup Functions
--
-- Security Design:
-- 1. All tenant-owned tables have ENABLE + FORCE ROW LEVEL SECURITY.
-- 2. Policy is fail-closed: if `app.current_tenant_id` is unset/empty, 0 rows match.
-- 3. Unauthenticated flows (login, refresh, logout, register duplicate check)
--    use narrowly scoped SECURITY DEFINER functions with fixed `search_path = pg_catalog, public`.
-- 4. These functions NEVER return password_hash, pin_hash, or user PII — only
--    minimal routing keys (tenant_id / boolean) so all password, role, and token
--    checks still execute inside `withTenantContext()` under full RLS.
-- =============================================================================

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
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON public.%I;', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_policy ON public.%I
         USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)
         WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid);',
      tbl
    );
  END LOOP;
END
$$;

-- `roles`: allows reading system template roles (tenant_id IS NULL) or current tenant's roles;
-- writes are strictly scoped to the active tenant.
ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.roles FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS roles_tenant_read_policy ON public.roles;
DROP POLICY IF EXISTS roles_tenant_write_policy ON public.roles;

CREATE POLICY roles_tenant_read_policy ON public.roles
  FOR SELECT
  USING (
    tenant_id IS NULL
    OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
  );

CREATE POLICY roles_tenant_write_policy ON public.roles
  FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

-- =============================================================================
-- Narrow SECURITY DEFINER Authentication Routing Functions
-- =============================================================================

-- 1. Check whether an active account exists for an email during registration.
-- Returns ONLY a boolean; zero user/tenant data exposed.
CREATE OR REPLACE FUNCTION public.auth_email_exists(p_email TEXT)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE lower(u.email) = lower(trim(p_email))
      AND u.deleted_at IS NULL
  );
$$;

-- 2. Resolve (tenant_id, user_id, tenant_status) for email login.
-- NEVER returns password_hash, pin_hash, phone, or other PII.
CREATE OR REPLACE FUNCTION public.auth_resolve_login_tenant(
  p_email TEXT,
  p_tenant_slug TEXT DEFAULT NULL
)
RETURNS TABLE (
  tenant_id UUID,
  user_id UUID,
  tenant_status TEXT
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT u.tenant_id, u.id AS user_id, t.status::TEXT AS tenant_status
  FROM public.users u
  INNER JOIN public.tenants t ON t.id = u.tenant_id
  WHERE lower(u.email) = lower(trim(p_email))
    AND u.deleted_at IS NULL
    AND u.is_active = TRUE
    AND (p_tenant_slug IS NULL OR t.slug = p_tenant_slug)
  LIMIT 1;
$$;

-- 3. Resolve (tenant_id, token_id) for refresh/logout by SHA-256 token_hash.
-- NEVER returns user PII, family_id, or token_hash.
CREATE OR REPLACE FUNCTION public.auth_resolve_refresh_token_tenant(p_token_hash TEXT)
RETURNS TABLE (
  tenant_id UUID,
  token_id UUID
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT rt.tenant_id, rt.id AS token_id
  FROM public.refresh_tokens rt
  WHERE rt.token_hash = p_token_hash
  LIMIT 1;
$$;

-- Lock down EXECUTE permissions: revoke from PUBLIC, grant only to restaurantos_app.
REVOKE ALL ON FUNCTION public.auth_email_exists(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.auth_resolve_login_tenant(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.auth_resolve_refresh_token_tenant(TEXT) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'restaurantos_app') THEN
    GRANT USAGE ON SCHEMA public TO restaurantos_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO restaurantos_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO restaurantos_app;
    GRANT EXECUTE ON FUNCTION public.auth_email_exists(TEXT) TO restaurantos_app;
    GRANT EXECUTE ON FUNCTION public.auth_resolve_login_tenant(TEXT, TEXT) TO restaurantos_app;
    GRANT EXECUTE ON FUNCTION public.auth_resolve_refresh_token_tenant(TEXT) TO restaurantos_app;
  END IF;
END
$$;
