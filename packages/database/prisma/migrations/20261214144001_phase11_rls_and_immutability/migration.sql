-- Phase 11: FORCE ROW LEVEL SECURITY & Print Job Audit Immutability

ALTER TABLE "mobile_device_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mobile_device_tokens" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_policy ON "mobile_device_tokens";
CREATE POLICY tenant_isolation_policy ON "mobile_device_tokens"
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

ALTER TABLE "print_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "print_jobs" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_policy ON "print_jobs";
CREATE POLICY tenant_isolation_policy ON "print_jobs"
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

-- Prevent hard deletion of print_jobs audit trail
CREATE OR REPLACE FUNCTION prevent_print_jobs_delete()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'Hard deletion of print_jobs audit records is prohibited.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_print_jobs_delete ON "print_jobs";
CREATE TRIGGER trg_prevent_print_jobs_delete
    BEFORE DELETE ON "print_jobs"
    FOR EACH ROW EXECUTE FUNCTION prevent_print_jobs_delete();

-- Least-privilege grants to restaurantos_app
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restaurantos_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "mobile_device_tokens" TO restaurantos_app;
        GRANT SELECT, INSERT, UPDATE ON TABLE "print_jobs" TO restaurantos_app;
    END IF;
END $$;
