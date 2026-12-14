-- Phase 12 Post-Deployment Security Hardening: Least-Privilege Table Grants
-- Revokes unnecessary runtime privileges from restaurantos_app (NOBYPASSRLS)
-- on Prisma migration history and read-only global RBAC metadata tables.

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restaurantos_app') THEN
        IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
            REVOKE ALL ON TABLE public."_prisma_migrations" FROM restaurantos_app;
        END IF;

        IF to_regclass('public.permissions') IS NOT NULL THEN
            REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public."permissions" FROM restaurantos_app;
            GRANT SELECT ON TABLE public."permissions" TO restaurantos_app;
        END IF;

        IF to_regclass('public.role_permissions') IS NOT NULL THEN
            REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public."role_permissions" FROM restaurantos_app;
            GRANT SELECT ON TABLE public."role_permissions" TO restaurantos_app;
        END IF;
    END IF;
END $$;
