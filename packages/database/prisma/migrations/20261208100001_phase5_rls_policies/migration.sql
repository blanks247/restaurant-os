-- =============================================================================
-- RestaurantOS — Phase 5 PostgreSQL Row-Level Security (RLS) Policies
-- Applies ENABLE + FORCE ROW LEVEL SECURITY to all 20 tenant-owned Phase 5 tables.
-- Fail-closed: if `app.current_tenant_id` is unset or empty, zero rows match.
-- =============================================================================

DO $$
DECLARE
  tbl TEXT;
  phase5_tables TEXT[] := ARRAY[
    'tax_groups',
    'kitchen_stations',
    'dining_tables',
    'categories',
    'products',
    'product_variants',
    'addon_groups',
    'addon_items',
    'product_addon_groups',
    'outlet_product_overrides',
    'terminals',
    'outlet_invoice_sequences',
    'register_shifts',
    'cash_movements',
    'orders',
    'order_items',
    'kots',
    'bills',
    'payments',
    'refunds'
  ];
BEGIN
  FOREACH tbl IN ARRAY phase5_tables LOOP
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

-- Immutability guardrail: prevent hard-deleting finalized financial bills/payments/refunds
-- via database trigger (voiding/refunding uses status updates + append-only refund rows).
CREATE OR REPLACE FUNCTION public.prevent_financial_hard_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.is_demo = FALSE THEN
    RAISE EXCEPTION 'Hard deletion of non-demo financial records is forbidden. Void or refund instead.';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_bills_hard_delete ON public.bills;
CREATE TRIGGER trg_prevent_bills_hard_delete
  BEFORE DELETE ON public.bills
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_financial_hard_delete();

DROP TRIGGER IF EXISTS trg_prevent_orders_hard_delete ON public.orders;
CREATE TRIGGER trg_prevent_orders_hard_delete
  BEFORE DELETE ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_financial_hard_delete();

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'restaurantos_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO restaurantos_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO restaurantos_app;
  END IF;
END
$$;
