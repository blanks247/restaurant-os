-- Phase 8: FORCE Row-Level Security on tenant-owned expenses & DB-level immutability triggers

-- 1. Enable and FORCE RLS on tenant-owned expenses table
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS expenses_tenant_isolation ON public.expenses;
CREATE POLICY expenses_tenant_isolation ON public.expenses
  USING (
    current_setting('app.current_tenant_id', true) IS NOT NULL
    AND current_setting('app.current_tenant_id', true) <> ''
    AND tenant_id = current_setting('app.current_tenant_id', true)::uuid
  )
  WITH CHECK (
    current_setting('app.current_tenant_id', true) IS NOT NULL
    AND current_setting('app.current_tenant_id', true) <> ''
    AND tenant_id = current_setting('app.current_tenant_id', true)::uuid
  );

-- 2. Immutability trigger: forbid hard deletion on expenses & subscription_payments
CREATE OR REPLACE FUNCTION public.prevent_phase8_financial_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Hard deletion on % is forbidden to preserve financial audit history. Use void/reversal status instead.', TG_TABLE_NAME
    USING ERRCODE = 'P0001';
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_expenses_delete ON public.expenses;
CREATE TRIGGER trg_prevent_expenses_delete
  BEFORE DELETE ON public.expenses
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_phase8_financial_delete();

DROP TRIGGER IF EXISTS trg_prevent_subscription_payments_delete ON public.subscription_payments;
CREATE TRIGGER trg_prevent_subscription_payments_delete
  BEFORE DELETE ON public.subscription_payments
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_phase8_financial_delete();

-- 3. Append-only immutability trigger on platform_audit_logs (block UPDATE & DELETE)
CREATE OR REPLACE FUNCTION public.prevent_platform_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'platform_audit_logs is append-only; UPDATE and DELETE are forbidden.'
    USING ERRCODE = 'P0001';
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_platform_audit_mutation ON public.platform_audit_logs;
CREATE TRIGGER trg_prevent_platform_audit_mutation
  BEFORE UPDATE OR DELETE ON public.platform_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_platform_audit_mutation();

-- 4. Least-privilege table grants to non-superuser restaurantos_app role
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restaurantos_app') THEN
    GRANT SELECT, INSERT, UPDATE ON public.expenses TO restaurantos_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.system_announcements TO restaurantos_app;
    GRANT SELECT, INSERT ON public.subscription_payments TO restaurantos_app;
    GRANT SELECT, INSERT, UPDATE ON public.super_admins TO restaurantos_app;
    GRANT SELECT, INSERT, UPDATE ON public.plans TO restaurantos_app;
    GRANT SELECT, INSERT, UPDATE ON public.subscriptions TO restaurantos_app;
    GRANT SELECT, INSERT ON public.platform_audit_logs TO restaurantos_app;
    GRANT SELECT, UPDATE ON public.tenants TO restaurantos_app;
  END IF;
END
$$;
