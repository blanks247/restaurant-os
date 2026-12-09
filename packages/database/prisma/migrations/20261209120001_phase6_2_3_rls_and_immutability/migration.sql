-- =============================================================================
-- RestaurantOS — Phase 6.2 + 6.3 PostgreSQL RLS Policies & Financial Immutability
-- 1. Applies ENABLE + FORCE ROW LEVEL SECURITY to all 16 tenant-owned tables.
-- 2. Blocks UPDATE & DELETE on append-only financial/price/snapshot tables.
-- 3. Blocks DELETE on supplier_invoices and purchase_returns.
-- =============================================================================

DO $$
DECLARE
  tbl TEXT;
  phase6_23_tables TEXT[] := ARRAY[
    'recipes',
    'recipe_versions',
    'recipe_ingredients',
    'recipe_substitutions',
    'recipe_cost_snapshots',
    'suppliers',
    'supplier_items',
    'supplier_price_history',
    'purchase_orders',
    'purchase_order_items',
    'goods_received_notes',
    'grn_items',
    'supplier_invoices',
    'supplier_payments',
    'purchase_returns',
    'purchase_return_items'
  ];
BEGIN
  FOREACH tbl IN ARRAY phase6_23_tables LOOP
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

-- Append-only immutability trigger (blocks BOTH UPDATE and DELETE)
CREATE OR REPLACE FUNCTION public.prevent_append_only_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only: % is forbidden.', TG_TABLE_NAME, TG_OP;
END;
$$;

DO $$
DECLARE
  tbl TEXT;
  append_only_tables TEXT[] := ARRAY[
    'goods_received_notes',
    'supplier_payments',
    'supplier_price_history',
    'recipe_cost_snapshots'
  ];
BEGIN
  FOREACH tbl IN ARRAY append_only_tables LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_prevent_%I_mutation ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_prevent_%I_mutation
         BEFORE UPDATE OR DELETE ON public.%I
         FOR EACH ROW EXECUTE FUNCTION public.prevent_append_only_mutation();',
      tbl, tbl
    );
  END LOOP;
END
$$;

-- Hard-delete prevention on financial invoices & purchase returns
CREATE OR REPLACE FUNCTION public.prevent_procurement_hard_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'Hard deletion on % is forbidden to preserve financial audit history.', TG_TABLE_NAME;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_supplier_invoices_delete ON public.supplier_invoices;
CREATE TRIGGER trg_prevent_supplier_invoices_delete
  BEFORE DELETE ON public.supplier_invoices
  FOR EACH ROW EXECUTE FUNCTION public.prevent_procurement_hard_delete();

DROP TRIGGER IF EXISTS trg_prevent_purchase_returns_delete ON public.purchase_returns;
CREATE TRIGGER trg_prevent_purchase_returns_delete
  BEFORE DELETE ON public.purchase_returns
  FOR EACH ROW EXECUTE FUNCTION public.prevent_procurement_hard_delete();

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'restaurantos_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO restaurantos_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO restaurantos_app;
  END IF;
END
$$;
