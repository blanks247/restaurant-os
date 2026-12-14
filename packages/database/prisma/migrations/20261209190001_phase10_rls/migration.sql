-- Phase 10: FORCE Row-Level Security on ai_conversations & ai_messages

DO $$
DECLARE
  tbl text;
  phase10_tables text[] := ARRAY['ai_conversations', 'ai_messages'];
BEGIN
  FOREACH tbl IN ARRAY phase10_tables LOOP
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

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restaurantos_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_conversations TO restaurantos_app;
    GRANT SELECT, INSERT ON public.ai_messages TO restaurantos_app;
  END IF;
END
$$;
