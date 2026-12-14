import { Module } from "@nestjs/common";
import { PrismaClient } from "@restaurant-os/database";
import { AnalyticsController } from "./analytics/analytics.controller";
import { AnalyticsService } from "./analytics/analytics.service";
import { AiAssistantController } from "./ai-assistant/ai-assistant.controller";
import { AiAssistantService } from "./ai-assistant/ai-assistant.service";
import { AuthController } from "./auth/auth.controller";
import { AuthService } from "./auth/auth.service";
import { BiController } from "./bi/bi.controller";
import { BiService } from "./bi/bi.service";
import { CrmController } from "./crm/crm.controller";
import { CrmService } from "./crm/crm.service";
import { FinanceController } from "./finance/finance.controller";
import { FinanceService } from "./finance/finance.service";
import { HealthController } from "./health.controller";
import { IntegrationsController } from "./integrations/integrations.controller";
import { IntegrationsService } from "./integrations/integrations.service";
import { InventoryController } from "./inventory/inventory.controller";
import { InventoryService } from "./inventory/inventory.service";
import { KitchenController } from "./kitchen/kitchen.controller";
import { KitchenGateway } from "./kitchen/kitchen.gateway";
import { KitchenService } from "./kitchen/kitchen.service";
import { MenuController } from "./menu/menu.controller";
import { MenuSchedulesController } from "./menu/menu-schedules.controller";
import { MenuSchedulesService } from "./menu/menu-schedules.service";
import { MenuService } from "./menu/menu.service";
import { MobileController } from "./mobile/mobile.controller";
import { MobileService } from "./mobile/mobile.service";
import { OnboardingController } from "./onboarding/onboarding.controller";
import { OnboardingService } from "./onboarding/onboarding.service";
import {
  PublicOnlineOrderingController,
  StaffOnlineOrderingController,
} from "./online-ordering/online-ordering.controller";
import { OnlineOrderingService } from "./online-ordering/online-ordering.service";
import { OperationsController } from "./operations/operations.controller";
import { OperationsService } from "./operations/operations.service";
import { PaymentGatewayService } from "./payments/payment-gateway.service";
import { PosBillingService } from "./pos/pos-billing.service";
import { PosController } from "./pos/pos.controller";
import { RegisterShiftService } from "./pos/register-shift.service";
import { PoPdfService } from "./procurement/po-pdf.service";
import { ProcurementController } from "./procurement/procurement.controller";
import { ProcurementService } from "./procurement/procurement.service";
import { RecipesController } from "./recipes/recipes.controller";
import { RecipesService } from "./recipes/recipes.service";
import { RedisService } from "./redis/redis.service";
import { StaffOpsController } from "./staff-ops/staff-ops.controller";
import { StaffOpsService } from "./staff-ops/staff-ops.service";
import { SyncController } from "./sync/sync.controller";
import { SyncService } from "./sync/sync.service";
import { AuditLogService } from "./security/audit-log.service";
import { CsrfGuard } from "./security/csrf.guard";
import { RateLimiterService } from "./security/rate-limiter.service";
import { StructuredLogger } from "./security/structured-logger.service";
import { PermissionsGuard, TenantAuthGuard } from "./security/tenant-auth.guard";
import {
  PublicAnnouncementsController,
  SuperAdminController,
} from "./super-admin/super-admin.controller";
import { SuperAdminAuthGuard } from "./super-admin/super-admin.guard";
import { SuperAdminService } from "./super-admin/super-admin.service";

@Module({
  controllers: [
    HealthController,
    AuthController,
    OnboardingController,
    OperationsController,
    MenuController,
    PosController,
    SyncController,
    KitchenController,
    InventoryController,
    RecipesController,
    ProcurementController,
    PublicOnlineOrderingController,
    StaffOnlineOrderingController,
    IntegrationsController,
    FinanceController,
    AnalyticsController,
    SuperAdminController,
    PublicAnnouncementsController,
    CrmController,
    StaffOpsController,
    MenuSchedulesController,
    BiController,
    AiAssistantController,
    MobileController,
  ],
  providers: [
    {
      provide: PrismaClient,
      useFactory: () => new PrismaClient(),
    },
    StructuredLogger,
    RateLimiterService,
    AuditLogService,
    CsrfGuard,
    TenantAuthGuard,
    PermissionsGuard,
    KitchenGateway,
    AuthService,
    OnboardingService,
    OperationsService,
    MenuService,
    RegisterShiftService,
    PosBillingService,
    SyncService,
    KitchenService,
    InventoryService,
    RecipesService,
    PoPdfService,
    ProcurementService,
    PaymentGatewayService,
    IntegrationsService,
    OnlineOrderingService,
    FinanceService,
    AnalyticsService,
    SuperAdminAuthGuard,
    SuperAdminService,
    CrmService,
    StaffOpsService,
    MenuSchedulesService,
    BiService,
    AiAssistantService,
    MobileService,
    RedisService,
  ],
})
export class AppModule {}
