import { Injectable } from "@nestjs/common";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";

export interface AuditEntryInput {
  tenantId: string;
  outletId?: string | null;
  actorUserId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  beforeState?: Record<string, unknown> | null;
  afterState?: Record<string, unknown> | null;
  ipAddress?: string | null;
}

@Injectable()
export class AuditLogService {
  constructor(private readonly prisma: PrismaClient) {}

  async record(entry: AuditEntryInput): Promise<void> {
    await withTenantContext(this.prisma, entry.tenantId, async (tx) => {
      await tx.auditLog.create({
        data: {
          tenantId: entry.tenantId,
          outletId: entry.outletId ?? null,
          actorUserId: entry.actorUserId ?? null,
          action: entry.action,
          entityType: entry.entityType,
          entityId: entry.entityId,
          beforeState: (entry.beforeState ?? undefined) as never,
          afterState: (entry.afterState ?? undefined) as never,
          ipAddress: entry.ipAddress ?? null,
        },
      });
    });
  }
}
