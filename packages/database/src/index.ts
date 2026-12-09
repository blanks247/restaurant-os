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

export async function resolveStorefrontTenant(
  prisma: PrismaClient,
  slug: string,
): Promise<{ tenantId: string; outletId: string; configId: string } | null> {
  const rows = await prisma.$queryRaw<
    Array<{ tenant_id: string; outlet_id: string; config_id: string }>
  >`
    SELECT tenant_id, outlet_id, config_id
    FROM public.resolve_storefront_tenant(${slug})
  `;
  const row = rows[0];
  if (!row) return null;
  return {
    tenantId: row.tenant_id,
    outletId: row.outlet_id,
    configId: row.config_id,
  };
}

export async function resolveTableQrTenant(
  prisma: PrismaClient,
  qrToken: string,
): Promise<{ tenantId: string; outletId: string; tableId: string } | null> {
  const rows = await prisma.$queryRaw<
    Array<{ tenant_id: string; outlet_id: string; table_id: string }>
  >`
    SELECT tenant_id, outlet_id, table_id
    FROM public.resolve_table_qr_tenant(${qrToken})
  `;
  const row = rows[0];
  if (!row) return null;
  return {
    tenantId: row.tenant_id,
    outletId: row.outlet_id,
    tableId: row.table_id,
  };
}

export async function resolveOnlineOrderTrackingTenant(
  prisma: PrismaClient,
  trackingToken: string,
): Promise<{ tenantId: string; outletId: string; onlineOrderId: string } | null> {
  const rows = await prisma.$queryRaw<
    Array<{ tenant_id: string; outlet_id: string; online_order_id: string }>
  >`
    SELECT tenant_id, outlet_id, online_order_id
    FROM public.resolve_online_order_tracking_tenant(${trackingToken})
  `;
  const row = rows[0];
  if (!row) return null;
  return {
    tenantId: row.tenant_id,
    outletId: row.outlet_id,
    onlineOrderId: row.online_order_id,
  };
}

export async function resolvePaymentGatewayOrderTenant(
  prisma: PrismaClient,
  gatewayOrderId: string,
): Promise<{ tenantId: string; outletId: string; transactionId: string } | null> {
  const rows = await prisma.$queryRaw<
    Array<{ tenant_id: string; outlet_id: string; transaction_id: string }>
  >`
    SELECT tenant_id, outlet_id, transaction_id
    FROM public.resolve_payment_gateway_order_tenant(${gatewayOrderId})
  `;
  const row = rows[0];
  if (!row) return null;
  return {
    tenantId: row.tenant_id,
    outletId: row.outlet_id,
    transactionId: row.transaction_id,
  };
}

export { PrismaClient, Prisma };
