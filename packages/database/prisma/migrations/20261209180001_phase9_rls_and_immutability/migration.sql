-- Phase 9: FORCE Row-Level Security on all 9 tenant-owned tables + append-only loyalty_transactions trigger

DO $$
DECLARE
  tbl text;
  phase9_tables text[] := ARRAY[
    'loyalty_programs',
    'loyalty_transactions',
    'customer_feedbacks',
    'crm_campaigns',
    'staff_attendances',
    'staff_leave_requests',
    'staff_shift_rosters',
    'staff_tasks',
    'menu_schedules'
  ];
BEGIN
  FOREACH tbl IN ARRAY phase9_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_tenant_isolation', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I
        USING (
          current_setting(''app.current_tenant_id'', true) IS NOT NULL
          AND current_setting(''app.current_tenant_id'', true) <> ''''
          AND tenant_id = current_setting(''app.current_tenant_id'', true)::uuid
        )
        WITH CHECK (
          current_setting(''app.current_tenant_id'', true) IS NOT NULL
          AND current_setting(''app.current_tenant_id'', true) <> ''''
          AND tenant_id = current_setting(''app.current_tenant_id'', true)::uuid
        )',
      tbl || '_tenant_isolation',
      tbl
    );
  END LOOP;
END
$$;

-- Append-only ledger immutability for loyalty_transactions (block UPDATE & DELETE)
CREATE OR REPLACE FUNCTION public.prevent_loyalty_txn_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'loyalty_transactions is append-only; UPDATE and DELETE are forbidden.'
    USING ERRCODE = 'P0001';
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_loyalty_transactions_mutation ON public.loyalty_transactions;
CREATE TRIGGER trg_prevent_loyalty_transactions_mutation
  BEFORE UPDATE OR DELETE ON public.loyalty_transactions
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_loyalty_txn_mutation();

-- Least-privilege table grants to non-superuser restaurantos_app role
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restaurantos_app') THEN
    GRANT SELECT, INSERT, UPDATE ON public.loyalty_programs TO restaurantos_app;
    GRANT SELECT, INSERT ON public.loyalty_transactions TO restaurantos_app;
    GRANT SELECT, INSERT ON public.customer_feedbacks TO restaurantos_app;
    GRANT SELECT, INSERT, UPDATE ON public.crm_campaigns TO restaurantos_app;
    GRANT SELECT, INSERT, UPDATE ON public.staff_attendances TO restaurantos_app;
    GRANT SELECT, INSERT, UPDATE ON public.staff_leave_requests TO restaurantos_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.staff_shift_rosters TO restaurantos_app;
    GRANT SELECT, INSERT, UPDATE ON public.staff_tasks TO restaurantos_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.menu_schedules TO restaurantos_app;
  END IF;
END
$$;
