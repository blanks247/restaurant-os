-- =============================================================================
-- RestaurantOS — Phase 6.1 PostgreSQL RLS Policies & Stock Ledger Immutability
-- 1. Applies ENABLE + FORCE ROW LEVEL SECURITY to all 10 tenant-owned Phase 6.1 tables.
-- 2. Installs BEFORE UPDATE OR DELETE trigger blocking ALL mutations on stock_movements.
-- =============================================================================

DO $$
DECLARE
  tbl TEXT;
  phase6_1_tables TEXT[] := ARRAY[
    'inventory_items',
    'inventory_unit_conversions',
    'outlet_stock_balances',
    'inventory_batches',
    'stock_movements',
    'wastage_logs',
    'stock_counts',
    'stock_count_items',
    'stock_transfers',
    'stock_transfer_items'
  ];
BEGIN
  FOREACH tbl IN ARRAY phase6_1_tables LOOP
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

-- Append-only ledger immutability: block BOTH UPDATE and DELETE on stock_movements
-- Corrections MUST happen through new compensating movements.
CREATE OR REPLACE FUNCTION public.prevent_stock_movements_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'stock_movements is append-only: % is forbidden. Post a compensating movement instead.', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_stock_movements_mutation ON public.stock_movements;
CREATE TRIGGER trg_prevent_stock_movements_mutation
  BEFORE UPDATE OR DELETE ON public.stock_movements
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_stock_movements_mutation();

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'restaurantos_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO restaurantos_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO restaurantos_app;
  END IF;
END
$$;
