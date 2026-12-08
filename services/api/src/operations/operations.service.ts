import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import {
  DEFAULT_LOCALE,
  RoleCode,
  type AuthenticatedTenantUser,
} from "@restaurant-os/types";
import { AuditLogService } from "../security/audit-log.service";
import { hashSecret } from "../security/password.util";
import type {
  CreateKitchenStationDto,
  CreateOutletDto,
  CreateStaffDto,
  CreateTableDto,
} from "./operations.dto";

@Injectable()
export class OperationsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly auditLog: AuditLogService,
  ) {}

  private assertOutletAuthorized(user: AuthenticatedTenantUser, outletId: string): void {
    if (!user.isAllOutlets && !user.allowedOutletIds.includes(outletId)) {
      throw new ForbiddenException({
        code: "OUTLET_ACCESS_DENIED",
        message: "You are not authorized to access this outlet.",
      });
    }
  }

  // --- OUTLETS ---

  async listOutlets(user: AuthenticatedTenantUser) {
    return withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.outlet.findMany({
        where: {
          deletedAt: null,
          ...(user.isAllOutlets ? {} : { id: { in: user.allowedOutletIds } }),
        },
        orderBy: { createdAt: "asc" },
      }),
    );
  }

  async createOutlet(
    user: AuthenticatedTenantUser,
    dto: CreateOutletDto,
    ipAddress?: string,
  ) {
    const outlet = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const restaurant = await tx.restaurant.findFirst({
        where: { deletedAt: null },
        orderBy: { createdAt: "asc" },
      });
      if (!restaurant) {
        throw new NotFoundException("Restaurant profile not found.");
      }
      return tx.outlet.create({
        data: {
          tenantId: user.tenantId,
          restaurantId: restaurant.id,
          name: dto.name.trim(),
          code: dto.code.trim().toUpperCase(),
          phone: dto.phone?.trim() ?? null,
          gstinOverride: dto.gstinOverride?.trim() ?? null,
          defaultLocale: dto.defaultLocale ?? DEFAULT_LOCALE,
        },
      });
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      outletId: outlet.id,
      actorUserId: user.userId,
      action: "OUTLET_CREATED",
      entityType: "outlet",
      entityId: outlet.id,
      afterState: { name: outlet.name, code: outlet.code },
      ipAddress,
    });

    return outlet;
  }

  // --- DINING TABLES ---

  async listTables(user: AuthenticatedTenantUser, outletId: string) {
    this.assertOutletAuthorized(user, outletId);
    return withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.diningTable.findMany({
        where: { outletId, deletedAt: null },
        orderBy: [{ sectionName: "asc" }, { tableNumber: "asc" }],
      }),
    );
  }

  async createTable(
    user: AuthenticatedTenantUser,
    dto: CreateTableDto,
    ipAddress?: string,
  ) {
    this.assertOutletAuthorized(user, dto.outletId);
    const table = await withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.diningTable.create({
        data: {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          sectionName: dto.sectionName?.trim() || "Main Hall",
          tableNumber: dto.tableNumber.trim(),
          capacity: dto.capacity ?? 4,
        },
      }),
    );

    await this.auditLog.record({
      tenantId: user.tenantId,
      outletId: dto.outletId,
      actorUserId: user.userId,
      action: "TABLE_CREATED",
      entityType: "dining_table",
      entityId: table.id,
      afterState: { tableNumber: table.tableNumber, capacity: table.capacity },
      ipAddress,
    });

    return table;
  }

  // --- KITCHEN STATIONS ---

  async listKitchenStations(user: AuthenticatedTenantUser, outletId: string) {
    this.assertOutletAuthorized(user, outletId);
    return withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.kitchenStation.findMany({
        where: { outletId, deletedAt: null },
        orderBy: { name: "asc" },
      }),
    );
  }

  async createKitchenStation(
    user: AuthenticatedTenantUser,
    dto: CreateKitchenStationDto,
    ipAddress?: string,
  ) {
    this.assertOutletAuthorized(user, dto.outletId);
    const station = await withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.kitchenStation.create({
        data: {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          name: dto.name.trim(),
          code: dto.code.trim().toUpperCase(),
        },
      }),
    );

    await this.auditLog.record({
      tenantId: user.tenantId,
      outletId: dto.outletId,
      actorUserId: user.userId,
      action: "KITCHEN_STATION_CREATED",
      entityType: "kitchen_station",
      entityId: station.id,
      afterState: { name: station.name, code: station.code },
      ipAddress,
    });

    return station;
  }

  // --- STAFF & SECURE PIN MANAGEMENT ---

  async listStaff(user: AuthenticatedTenantUser) {
    return withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const users = await tx.user.findMany({
        where: { deletedAt: null },
        select: {
          id: true,
          fullName: true,
          email: true,
          phone: true,
          preferredLocale: true,
          isActive: true,
          createdAt: true,
          pinHash: true,
          outletRoles: {
            select: {
              outletId: true,
              isAllOutlets: true,
              role: { select: { code: true, name: true, maxDiscountPct: true } },
            },
          },
        },
        orderBy: { createdAt: "asc" },
      });

      // Never expose pinHash or passwordHash — only boolean `hasPin`
      return users.map(({ pinHash, ...safe }) => ({
        ...safe,
        hasPin: Boolean(pinHash),
      }));
    });
  }

  async createStaff(
    user: AuthenticatedTenantUser,
    dto: CreateStaffDto,
    ipAddress?: string,
  ) {
    if (dto.roleCode === RoleCode.OWNER && user.roleCode !== RoleCode.OWNER) {
      throw new ForbiddenException({
        code: "ONLY_OWNER_CAN_ASSIGN_OWNER",
        message: "Only an Owner can create another Owner account.",
      });
    }

    const assignedOutlets = dto.outletIds ?? [];
    for (const oid of assignedOutlets) {
      this.assertOutletAuthorized(user, oid);
    }

    const email = dto.email.trim().toLowerCase();
    const passwordHash = await hashSecret(dto.password);
    const pinHash = dto.pin ? await hashSecret(dto.pin) : null;

    const created = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const existing = await tx.user.findFirst({
        where: { email, deletedAt: null },
      });
      if (existing) {
        throw new ConflictException({
          code: "STAFF_EMAIL_EXISTS",
          message: "A staff member with this email already exists in this restaurant.",
        });
      }

      const role = await tx.role.findFirst({
        where: {
          code: dto.roleCode,
          OR: [{ tenantId: user.tenantId }, { tenantId: null }],
        },
      });
      if (!role) {
        throw new NotFoundException(`Role ${dto.roleCode} not found.`);
      }

      const staffUser = await tx.user.create({
        data: {
          tenantId: user.tenantId,
          fullName: dto.fullName.trim(),
          email,
          phone: dto.phone?.trim() ?? null,
          passwordHash,
          pinHash,
          preferredLocale: dto.preferredLocale ?? DEFAULT_LOCALE,
        },
        select: {
          id: true,
          fullName: true,
          email: true,
          phone: true,
          preferredLocale: true,
          isActive: true,
        },
      });

      if (dto.isAllOutlets && user.isAllOutlets) {
        await tx.userOutletRole.create({
          data: {
            tenantId: user.tenantId,
            userId: staffUser.id,
            outletId: null,
            isAllOutlets: true,
            roleId: role.id,
          },
        });
      } else {
        for (const oid of assignedOutlets) {
          await tx.userOutletRole.create({
            data: {
              tenantId: user.tenantId,
              userId: staffUser.id,
              outletId: oid,
              isAllOutlets: false,
              roleId: role.id,
            },
          });
        }
      }

      return { ...staffUser, roleCode: dto.roleCode, hasPin: Boolean(pinHash) };
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: "STAFF_CREATED",
      entityType: "user",
      entityId: created.id,
      afterState: { roleCode: dto.roleCode, hasPin: Boolean(pinHash) },
      ipAddress,
    });

    return created;
  }

  async updateStaffPin(
    user: AuthenticatedTenantUser,
    staffUserId: string,
    pin: string,
    ipAddress?: string,
  ) {
    const pinHash = await hashSecret(pin);

    await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const target = await tx.user.findFirst({
        where: { id: staffUserId, deletedAt: null },
      });
      if (!target) {
        throw new NotFoundException("Staff member not found.");
      }
      await tx.user.update({
        where: { id: staffUserId },
        data: { pinHash },
      });
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: "STAFF_PIN_UPDATED",
      entityType: "user",
      entityId: staffUserId,
      ipAddress,
    });

    return { staffUserId, hasPin: true };
  }
}
