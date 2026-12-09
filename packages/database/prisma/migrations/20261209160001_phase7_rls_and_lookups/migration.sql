-- =============================================================================
-- RestaurantOS — Phase 7 PostgreSQL FORCE RLS, Immutability & Narrow Public Lookups
-- 1. Applies ENABLE + FORCE ROW LEVEL SECURITY to all 11 Phase 7 tables.
-- 2. Blocks hard DELETE on online_orders, payment_transactions, integration_event_logs, notification_logs.
-- 3. Installs narrow SECURITY DEFINER routing functions (returning ONLY IDs, zero PII/secrets)
--    for unauthenticated storefront slug, QR token, and order tracking token lookups.
-- =============================================================================

DO $$
DECLARE
  tbl TEXT;
  phase7_tables TEXT[] := ARRAY[
    'storefront_configs',
    'customer_profiles',
    'coupons',
    'delivery_zones',
    'table_qr_sessions',
    'online_orders',
    'payment_transactions',
    'integration_configs',
    'integration_event_logs',
    'notification_logs',
    'recipe_import_batches'
  ];
BEGIN
  FOREACH tbl IN ARRAY phase7_tables LOOP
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

CREATE OR REPLACE FUNCTION public.prevent_phase7_hard_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'Hard deletion on % is forbidden to preserve online order and payment audit history.', TG_TABLE_NAME;
END;
$$;

DO $$
DECLARE
  tbl TEXT;
  protected_tables TEXT[] := ARRAY[
    'online_orders',
    'payment_transactions',
    'integration_event_logs',
    'notification_logs'
  ];
BEGIN
  FOREACH tbl IN ARRAY protected_tables LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_prevent_%I_delete ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_prevent_%I_delete
         BEFORE DELETE ON public.%I
         FOR EACH ROW EXECUTE FUNCTION public.prevent_phase7_hard_delete();',
      tbl, tbl
    );
  END LOOP;
END
$$;

-- Narrow SECURITY DEFINER lookup: storefront slug -> tenant_id + outlet_id (zero PII)
CREATE OR REPLACE FUNCTION public.resolve_storefront_tenant(p_slug TEXT)
RETURNS TABLE(tenant_id UUID, outlet_id UUID, config_id UUID)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT sc.tenant_id, sc.outlet_id, sc.id AS config_id
  FROM public.storefront_configs sc
  INNER JOIN public.tenants t ON t.id = sc.tenant_id
  WHERE lower(sc.slug) = lower(trim(p_slug))
    AND sc.is_ordering_enabled = TRUE
    AND t.status IN ('TRIAL', 'ACTIVE')
  LIMIT 1;
$$;

-- Narrow SECURITY DEFINER lookup: table QR token -> tenant_id + outlet_id + table_id (zero PII)
CREATE OR REPLACE FUNCTION public.resolve_table_qr_tenant(p_qr_token TEXT)
RETURNS TABLE(tenant_id UUID, outlet_id UUID, table_id UUID)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT dt.tenant_id, dt.outlet_id, dt.id AS table_id
  FROM public.dining_tables dt
  INNER JOIN public.tenants t ON t.id = dt.tenant_id
  WHERE dt.qr_token = trim(p_qr_token)
    AND dt.is_active = TRUE
    AND dt.deleted_at IS NULL
    AND t.status IN ('TRIAL', 'ACTIVE')
  LIMIT 1;
$$;

-- Narrow SECURITY DEFINER lookup: online order tracking token -> tenant_id + outlet_id + online_order_id (zero PII)
CREATE OR REPLACE FUNCTION public.resolve_online_order_tracking_tenant(p_tracking_token TEXT)
RETURNS TABLE(tenant_id UUID, outlet_id UUID, online_order_id UUID)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT oo.tenant_id, oo.outlet_id, oo.id AS online_order_id
  FROM public.online_orders oo
  WHERE oo.tracking_token = trim(p_tracking_token)
  LIMIT 1;
$$;

-- Narrow SECURITY DEFINER lookup: payment gateway_order_id -> tenant_id + outlet_id + transaction_id (for webhooks)
CREATE OR REPLACE FUNCTION public.resolve_payment_gateway_order_tenant(p_gateway_order_id TEXT)
RETURNS TABLE(tenant_id UUID, outlet_id UUID, transaction_id UUID)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT pt.tenant_id, pt.outlet_id, pt.id AS transaction_id
  FROM public.payment_transactions pt
  WHERE pt.gateway_order_id = trim(p_gateway_order_id)
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.resolve_storefront_tenant(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.resolve_table_qr_tenant(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.resolve_online_order_tracking_tenant(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.resolve_payment_gateway_order_tenant(TEXT) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'restaurantos_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO restaurantos_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO restaurantos_app;
    GRANT EXECUTE ON FUNCTION public.resolve_storefront_tenant(TEXT) TO restaurantos_app;
    GRANT EXECUTE ON FUNCTION public.resolve_table_qr_tenant(TEXT) TO restaurantos_app;
    GRANT EXECUTE ON FUNCTION public.resolve_online_order_tracking_tenant(TEXT) TO restaurantos_app;
    GRANT EXECUTE ON FUNCTION public.resolve_payment_gateway_order_tenant(TEXT) TO restaurantos_app;
  END IF;
END
$$;
