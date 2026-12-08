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

export { PrismaClient, Prisma };
