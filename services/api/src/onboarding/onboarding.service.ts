import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import { paiseToRupees } from "@restaurant-os/utils";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
import { AuditLogService } from "../security/audit-log.service";

const REQUIRED_RESET_CONFIRMATION = "DELETE_DEMO_DATA";

@Injectable()
export class OnboardingService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly auditLog: AuditLogService,
  ) {}

  async getStatus(user: AuthenticatedTenantUser) {
    const tenant = await this.prisma.tenant.findUniqueOrThrow({
      where: { id: user.tenantId },
      select: {
        id: true,
        name: true,
        slug: true,
        defaultLocale: true,
        isDemoTenant: true,
        onboardingStep: true,
        onboardingCompletedAt: true,
      },
    });

    const counts = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const [outlets, categories, products, tables, staff, demoProducts] =
        await Promise.all([
          tx.outlet.count({ where: { deletedAt: null } }),
          tx.category.count({ where: { deletedAt: null } }),
          tx.product.count({ where: { deletedAt: null } }),
          tx.diningTable.count({ where: { deletedAt: null } }),
          tx.user.count({ where: { deletedAt: null } }),
          tx.product.count({ where: { isDemo: true, deletedAt: null } }),
        ]);
      return { outlets, categories, products, tables, staff, hasDemoData: demoProducts > 0 };
    });

    return { tenant, counts };
  }

  async updateStep(
    user: AuthenticatedTenantUser,
    step: number,
    completed?: boolean,
    ipAddress?: string,
  ) {
    const updated = await this.prisma.tenant.update({
      where: { id: user.tenantId },
      data: {
        onboardingStep: step,
        ...(completed ? { onboardingCompletedAt: new Date() } : {}),
      },
      select: {
        onboardingStep: true,
        onboardingCompletedAt: true,
      },
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: "ONBOARDING_STEP_UPDATED",
      entityType: "tenant",
      entityId: user.tenantId,
      afterState: { step, completed: Boolean(completed) },
      ipAddress,
    });

    return updated;
  }

  /**
   * Imports clearly marked `isDemo = true` cafe sample data in English, Hindi, and Telugu.
   * Never overwrites existing real records.
   */
  async importSampleData(
    user: AuthenticatedTenantUser,
    outletId: string,
    ipAddress?: string,
  ) {
    const hasAccess =
      user.isAllOutlets || user.allowedOutletIds.includes(outletId);
    if (!hasAccess) {
      throw new ForbiddenException({
        code: "OUTLET_ACCESS_DENIED",
        message: "Not authorized for the requested outlet.",
      });
    }

    const result = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const existingDemo = await tx.product.count({
        where: { isDemo: true, deletedAt: null },
      });
      if (existingDemo > 0) {
        return { imported: false, reason: "DEMO_DATA_ALREADY_PRESENT" };
      }

      const gst5 = await tx.taxGroup.create({
        data: {
          tenantId: user.tenantId,
          name: "GST 5% (CGST 2.5% + SGST 2.5%)",
          isInclusive: false,
          components: [
            { name: "CGST", ratePct: 2.5 },
            { name: "SGST", ratePct: 2.5 },
          ],
          isDemo: true,
        },
      });

      const mainKitchen = await tx.kitchenStation.create({
        data: {
          tenantId: user.tenantId,
          outletId,
          name: "Main Kitchen",
          code: "DEMO-MAIN",
          isDemo: true,
        },
      });

      const bevStation = await tx.kitchenStation.create({
        data: {
          tenantId: user.tenantId,
          outletId,
          name: "Beverages Bar",
          code: "DEMO-BEV",
          isDemo: true,
        },
      });

      for (let i = 1; i <= 4; i++) {
        await tx.diningTable.upsert({
          where: {
            tenantId_outletId_tableNumber: {
              tenantId: user.tenantId,
              outletId,
              tableNumber: `T-${String(i).padStart(2, "0")}`,
            },
          },
          update: {},
          create: {
            tenantId: user.tenantId,
            outletId,
            sectionName: "Main Hall",
            tableNumber: `T-${String(i).padStart(2, "0")}`,
            capacity: 4,
            isDemo: true,
          },
        });
      }

      const catBurgers = await tx.category.create({
        data: {
          tenantId: user.tenantId,
          nameI18n: { "en-IN": "Burgers", "hi-IN": "बर्गर", "te-IN": "బర్గర్లు" },
          sortOrder: 1,
          isDemo: true,
        },
      });

      const catCoffee = await tx.category.create({
        data: {
          tenantId: user.tenantId,
          nameI18n: { "en-IN": "Coffee & Shakes", "hi-IN": "कॉफी और शेक", "te-IN": "కాఫీ & షేక్స్" },
          sortOrder: 2,
          isDemo: true,
        },
      });

      const catSnacks = await tx.category.create({
        data: {
          tenantId: user.tenantId,
          nameI18n: { "en-IN": "Quick Bites", "hi-IN": "स्नैक्स", "te-IN": "స్నాక్స్" },
          sortOrder: 3,
          isDemo: true,
        },
      });

      const sampleProducts = [
        {
          categoryId: catBurgers.id,
          kitchenStationId: mainKitchen.id,
          shortCode: "CB1",
          dietaryType: "NON_VEG" as const,
          basePricePaise: 18000,
          nameI18n: {
            "en-IN": "Crispy Chicken Burger",
            "hi-IN": "क्रिस्पी चिकन बर्गर",
            "te-IN": "క్రిస్పీ చికెన్ బర్గర్",
          },
        },
        {
          categoryId: catBurgers.id,
          kitchenStationId: mainKitchen.id,
          shortCode: "PB1",
          dietaryType: "VEG" as const,
          basePricePaise: 15000,
          nameI18n: {
            "en-IN": "Paneer Tikka Burger",
            "hi-IN": "पनीर टिक्का बर्गर",
            "te-IN": "పనీర్ టిక్కా బర్గర్",
          },
        },
        {
          categoryId: catCoffee.id,
          kitchenStationId: bevStation.id,
          shortCode: "CC1",
          dietaryType: "VEG" as const,
          basePricePaise: 12000,
          nameI18n: {
            "en-IN": "Classic Cold Coffee",
            "hi-IN": "क्लासिक कोल्ड कॉफी",
            "te-IN": "క్లాసిక్ కోల్డ్ కాఫీ",
          },
        },
        {
          categoryId: catCoffee.id,
          kitchenStationId: bevStation.id,
          shortCode: "MC1",
          dietaryType: "VEG" as const,
          basePricePaise: 4000,
          nameI18n: {
            "en-IN": "Masala Chai",
            "hi-IN": "मसाला चाय",
            "te-IN": "మసాలా చాయ్",
          },
        },
        {
          categoryId: catSnacks.id,
          kitchenStationId: mainKitchen.id,
          shortCode: "FF1",
          dietaryType: "VEG" as const,
          basePricePaise: 9000,
          nameI18n: {
            "en-IN": "Peri Peri Fries",
            "hi-IN": "पेरी पेरी फ्राइज़",
            "te-IN": "పెరి పెరి ఫ్రైస్",
          },
        },
      ];

      for (const p of sampleProducts) {
        await tx.product.create({
          data: {
            tenantId: user.tenantId,
            categoryId: p.categoryId,
            taxGroupId: gst5.id,
            kitchenStationId: p.kitchenStationId,
            shortCode: p.shortCode,
            dietaryType: p.dietaryType,
            basePricePaise: p.basePricePaise,
            basePrice: paiseToRupees(p.basePricePaise),
            nameI18n: p.nameI18n,
            isDemo: true,
          },
        });
      }

      return { imported: true, productsCreated: sampleProducts.length, isDemo: true };
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      outletId,
      actorUserId: user.userId,
      action: "DEMO_DATA_IMPORTED",
      entityType: "outlet",
      entityId: outletId,
      afterState: result,
      ipAddress,
    });

    return result;
  }

  /**
   * Safe demo reset:
   * - Requires explicit confirmation string ("DELETE_DEMO_DATA").
   * - Refuses if real (non-demo) orders or bills exist on a non-demo tenant.
   * - Deletes ONLY records tagged `isDemo = true`. Never deletes real business records.
   */
  async resetDemoData(
    user: AuthenticatedTenantUser,
    confirmReset: string,
    ipAddress?: string,
  ) {
    if (confirmReset !== REQUIRED_RESET_CONFIRMATION) {
      throw new BadRequestException({
        code: "CONFIRMATION_REQUIRED",
        message: `Explicit confirmation "${REQUIRED_RESET_CONFIRMATION}" is required.`,
      });
    }

    const tenant = await this.prisma.tenant.findUniqueOrThrow({
      where: { id: user.tenantId },
      select: { isDemoTenant: true, status: true },
    });

    const summary = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const realOrders = await tx.order.count({ where: { isDemo: false } });
      const realBills = await tx.bill.count({ where: { isDemo: false } });

      if (!tenant.isDemoTenant && (realOrders > 0 || realBills > 0)) {
        throw new ConflictException({
          code: "REAL_TRANSACTIONS_PROTECTED",
          message:
            "Demo reset is blocked because real restaurant transactions exist. Archive demo items individually instead.",
        });
      }

      // Strictly delete ONLY `isDemo = true` records
      const billsDeleted = await tx.bill.deleteMany({ where: { isDemo: true } });
      const ordersDeleted = await tx.order.deleteMany({ where: { isDemo: true } });
      const productsDeleted = await tx.product.deleteMany({ where: { isDemo: true } });
      const categoriesDeleted = await tx.category.deleteMany({ where: { isDemo: true } });
      const tablesDeleted = await tx.diningTable.deleteMany({ where: { isDemo: true } });
      const stationsDeleted = await tx.kitchenStation.deleteMany({ where: { isDemo: true } });
      const taxGroupsDeleted = await tx.taxGroup.deleteMany({ where: { isDemo: true } });

      return {
        billsDeleted: billsDeleted.count,
        ordersDeleted: ordersDeleted.count,
        productsDeleted: productsDeleted.count,
        categoriesDeleted: categoriesDeleted.count,
        tablesDeleted: tablesDeleted.count,
        stationsDeleted: stationsDeleted.count,
        taxGroupsDeleted: taxGroupsDeleted.count,
      };
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: "DEMO_DATA_RESET",
      entityType: "tenant",
      entityId: user.tenantId,
      afterState: summary,
      ipAddress,
    });

    return summary;
  }
}
