import { Prisma, PrismaClient } from "@prisma/client";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function assertValidTenantId(tenantId: string): void {
  if (!tenantId || !UUID_REGEX.test(tenantId)) {
    throw new Error("Invalid or missing server-derived tenantId");
  }
}

/**
 * Executes a database operation inside an interactive PostgreSQL transaction
 * with `app.current_tenant_id` set transaction-locally (`set_config(..., true)`).
 *
 * Because the runtime DB user has `NOBYPASSRLS`, PostgreSQL itself blocks
 * reading or mutating any row whose `tenant_id` does not match `tenantId`.
 */
export async function withTenantContext<T>(
  prisma: PrismaClient,
  tenantId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  assertValidTenantId(tenantId);

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`;
    return fn(tx);
  });
}

/**
 * Narrow RLS-safe auth lookup: returns ONLY boolean whether an active email exists.
 */
export async function authEmailExists(
  prisma: PrismaClient,
  email: string,
): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ exists: boolean }>>`
    SELECT public.auth_email_exists(${email}) AS exists
  `;
  return Boolean(rows[0]?.exists);
}

/**
 * Narrow RLS-safe login routing lookup: returns ONLY (tenantId, userId, tenantStatus).
 * Never returns password_hash, pin_hash, phone, or other PII.
 */
export async function authResolveLoginTenant(
  prisma: PrismaClient,
  email: string,
  tenantSlug?: string | null,
): Promise<{ tenantId: string; userId: string; tenantStatus: string } | null> {
  const rows = await prisma.$queryRaw<
    Array<{ tenant_id: string; user_id: string; tenant_status: string }>
  >`
    SELECT tenant_id, user_id, tenant_status
    FROM public.auth_resolve_login_tenant(${email}, ${tenantSlug ?? null})
  `;
  const row = rows[0];
  if (!row) return null;
  return {
    tenantId: row.tenant_id,
    userId: row.user_id,
    tenantStatus: row.tenant_status,
  };
}

/**
 * Narrow RLS-safe refresh/logout routing lookup: returns ONLY (tenantId, tokenId).
 */
export async function authResolveRefreshTokenTenant(
  prisma: PrismaClient,
  tokenHash: string,
): Promise<{ tenantId: string; tokenId: string } | null> {
  const rows = await prisma.$queryRaw<
    Array<{ tenant_id: string; token_id: string }>
  >`
    SELECT tenant_id, token_id
    FROM public.auth_resolve_refresh_token_tenant(${tokenHash})
  `;
  const row = rows[0];
  if (!row) return null;
  return {
    tenantId: row.tenant_id,
    tokenId: row.token_id,
  };
}

export { PrismaClient, Prisma };
