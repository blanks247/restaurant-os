import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
import { isMenuScheduleActiveNow, serializeBigInts } from "@restaurant-os/utils";
import { AuditLogService } from "../security/audit-log.service";
import type {
  BulkMenuImportDto,
  CreateMenuScheduleDto,
  DuplicateOutletMenuDto,
  UpdateMenuScheduleDto,
} from "./menu-schedules.dto";

@Injectable()
export class MenuSchedulesService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly auditLog: AuditLogService,
  ) {}

  private assertOutletAccess(user: AuthenticatedTenantUser, outletId: string) {
    if (!user.isAllOutlets && !user.allowedOutletIds.includes(outletId)) {
      throw new ForbiddenException({
        code: "OUTLET_ACCESS_DENIED",
        message: "Not authorized to manage menu schedules for this outlet.",
      });
    }
  }

  async createSchedule(user: AuthenticatedTenantUser, dto: CreateMenuScheduleDto) {
    this.assertOutletAccess(user, dto.outletId);
    if (dto.startTime >= dto.endTime) {
      throw new BadRequestException("End time must be after start time (same-day window).");
    }
    const schedule = await withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.menuSchedule.create({
        data: {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          name: dto.name.trim(),
          scheduleType: dto.scheduleType,
          daysOfWeek: dto.daysOfWeek ?? [0, 1, 2, 3, 4, 5, 6],
          startTime: dto.startTime,
          endTime: dto.endTime,
          validFrom: dto.validFrom ? new Date(dto.validFrom) : null,
          validTo: dto.validTo ? new Date(dto.validTo) : null,
          discountBps: dto.discountBps ?? 0,
          productIds: dto.productIds ?? [],
          categoryIds: dto.categoryIds ?? [],
          orderTypes: dto.orderTypes ?? ["DINE_IN", "TAKEAWAY", "DELIVERY"],
          isActive: true,
        },
      }),
    );

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: "MENU_SCHEDULE_CREATED",
      entityType: "menu_schedule",
      entityId: schedule.id,
      afterState: { name: schedule.name, scheduleType: schedule.scheduleType },
    });

    return serializeBigInts({
      schedule: {
        ...schedule,
        isActiveNow: isMenuScheduleActiveNow(schedule),
      },
    });
  }

  async updateSchedule(
    user: AuthenticatedTenantUser,
    scheduleId: string,
    dto: UpdateMenuScheduleDto,
  ) {
    const updated = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const found = await tx.menuSchedule.findFirst({
        where: { id: scheduleId, tenantId: user.tenantId },
      });
      if (!found) throw new NotFoundException("Menu schedule not found.");
      this.assertOutletAccess(user, found.outletId);

      const nextStart = dto.startTime ?? found.startTime;
      const nextEnd = dto.endTime ?? found.endTime;
      if (nextStart >= nextEnd) {
        throw new BadRequestException("End time must be after start time.");
      }

      return tx.menuSchedule.update({
        where: { id: found.id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.scheduleType !== undefined ? { scheduleType: dto.scheduleType } : {}),
          ...(dto.daysOfWeek !== undefined ? { daysOfWeek: dto.daysOfWeek } : {}),
          ...(dto.startTime !== undefined ? { startTime: dto.startTime } : {}),
          ...(dto.endTime !== undefined ? { endTime: dto.endTime } : {}),
          ...(dto.discountBps !== undefined ? { discountBps: dto.discountBps } : {}),
          ...(dto.productIds !== undefined ? { productIds: dto.productIds } : {}),
          ...(dto.categoryIds !== undefined ? { categoryIds: dto.categoryIds } : {}),
          ...(dto.orderTypes !== undefined ? { orderTypes: dto.orderTypes } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      });
    });

    return serializeBigInts({
      schedule: {
        ...updated,
        isActiveNow: updated.isActive && isMenuScheduleActiveNow(updated),
      },
    });
  }

  async listSchedules(user: AuthenticatedTenantUser, outletId: string) {
    this.assertOutletAccess(user, outletId);
    const schedules = await withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.menuSchedule.findMany({
        where: { tenantId: user.tenantId, outletId },
        orderBy: { createdAt: "desc" },
      }),
    );
    const now = new Date();
    return serializeBigInts({
      schedules: schedules.map((s) => ({
        ...s,
        isActiveNow: s.isActive && isMenuScheduleActiveNow({ ...s, now }),
      })),
    });
  }

  async toggleSchedule(
    user: AuthenticatedTenantUser,
    scheduleId: string,
    isActive: boolean,
  ) {
    const updated = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const found = await tx.menuSchedule.findFirst({
        where: { id: scheduleId, tenantId: user.tenantId },
      });
      if (!found) throw new NotFoundException("Menu schedule not found.");
      this.assertOutletAccess(user, found.outletId);
      return tx.menuSchedule.update({
        where: { id: found.id },
        data: { isActive },
      });
    });
    return serializeBigInts({ schedule: updated });
  }

  async deleteSchedule(user: AuthenticatedTenantUser, scheduleId: string) {
    await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const found = await tx.menuSchedule.findFirst({
        where: { id: scheduleId, tenantId: user.tenantId },
      });
      if (!found) throw new NotFoundException("Menu schedule not found.");
      this.assertOutletAccess(user, found.outletId);
      await tx.menuSchedule.delete({ where: { id: found.id } });
    });
    return { deleted: true };
  }

  async bulkImportMenu(user: AuthenticatedTenantUser, dto: BulkMenuImportDto) {
    const res = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const existingCats = await tx.category.findMany({
        where: { tenantId: user.tenantId, deletedAt: null },
      });
      const catByName = new Map<string, string>();
      for (const c of existingCats) {
        const i18n = c.nameI18n as Record<string, string>;
        const en = (i18n?.["en-IN"] ?? Object.values(i18n)[0] ?? "").toLowerCase();
        if (en) catByName.set(en, c.id);
      }

      let createdCount = 0;
      const errors: Array<{ rowIndex: number; error: string }> = [];

      for (let idx = 0; idx < dto.rows.length; idx++) {
        const row = dto.rows[idx];
        try {
          const catKey = row.categoryName.trim().toLowerCase();
          let catId = catByName.get(catKey);
          if (!catId) {
            const newCat = await tx.category.create({
              data: {
                tenantId: user.tenantId,
                nameI18n: {
                  "en-IN": row.categoryName.trim(),
                  "hi-IN": row.categoryName.trim(),
                  "te-IN": row.categoryName.trim(),
                },
                sortOrder: catByName.size + 1,
              },
            });
            catId = newCat.id;
            catByName.set(catKey, catId);
          }

          await tx.product.create({
            data: {
              tenantId: user.tenantId,
              categoryId: catId,
              nameI18n: {
                "en-IN": row.nameEn.trim(),
                "hi-IN": (row.nameHi ?? row.nameEn).trim(),
                "te-IN": (row.nameTe ?? row.nameEn).trim(),
              },
              shortCode: row.shortCode?.trim() || null,
              basePricePaise: row.basePricePaise,
              basePrice: (row.basePricePaise / 100).toFixed(2),
              dietaryType: (row.foodType === "VEGAN" ? "VEG" : row.foodType ?? "VEG") as "VEG" | "NON_VEG" | "EGG",
            },
          });
          createdCount += 1;
        } catch (err) {
          errors.push({
            rowIndex: idx + 1,
            error: err instanceof Error ? err.message : "Failed to import row",
          });
        }
      }

      return { imported: createdCount, failed: errors.length, errors };
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: "MENU_BULK_IMPORTED",
      entityType: "product",
      entityId: user.tenantId,
      afterState: { imported: res.imported, failed: res.failed },
    });

    return res;
  }

  async exportMenuCsv(user: AuthenticatedTenantUser): Promise<{ filename: string; csv: string }> {
    const rows = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const products = await tx.product.findMany({
        where: { tenantId: user.tenantId, deletedAt: null },
        include: { category: { select: { nameI18n: true } } },
        orderBy: { createdAt: "asc" },
      });

      const lines = ["category_name,name_en,name_hi,name_te,short_code,base_price_paise,food_type"];
      for (const p of products) {
        const cat = p.category.nameI18n as Record<string, string>;
        const nm = p.nameI18n as Record<string, string>;
        const esc = (v: string) =>
          v.includes(",") || v.includes('"') ? `"${v.replace(/"/g, '""')}"` : v;
        lines.push(
          [
            esc(cat?.["en-IN"] ?? ""),
            esc(nm?.["en-IN"] ?? ""),
            esc(nm?.["hi-IN"] ?? ""),
            esc(nm?.["te-IN"] ?? ""),
            esc(p.shortCode ?? ""),
            String(p.basePricePaise),
            p.dietaryType,
          ].join(","),
        );
      }
      return lines;
    });

    return {
      filename: `restaurantos-menu-${new Date().toISOString().slice(0, 10)}.csv`,
      csv: rows.join("\n"),
    };
  }

  async duplicateOutletMenu(
    user: AuthenticatedTenantUser,
    dto: DuplicateOutletMenuDto,
  ) {
    if (dto.sourceOutletId === dto.targetOutletId) {
      throw new BadRequestException("Source and target outlets must be different.");
    }
    this.assertOutletAccess(user, dto.sourceOutletId);
    this.assertOutletAccess(user, dto.targetOutletId);

    const copied = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const sourceOverrides = await tx.outletProductOverride.findMany({
        where: { tenantId: user.tenantId, outletId: dto.sourceOutletId },
      });
      for (const ov of sourceOverrides) {
        await tx.outletProductOverride.upsert({
          where: {
            tenantId_outletId_productId: {
              tenantId: user.tenantId,
              outletId: dto.targetOutletId,
              productId: ov.productId,
            },
          },
          update: {
            priceOverridePaise: ov.priceOverridePaise,
            priceOverride: ov.priceOverride,
            isAvailable: ov.isAvailable,
          },
          create: {
            tenantId: user.tenantId,
            outletId: dto.targetOutletId,
            productId: ov.productId,
            priceOverridePaise: ov.priceOverridePaise,
            priceOverride: ov.priceOverride,
            isAvailable: ov.isAvailable,
          },
        });
      }
      return sourceOverrides.length;
    });

    return { copiedOverrides: copied };
  }
}
