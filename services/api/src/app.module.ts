import { Module } from "@nestjs/common";
import { PrismaClient } from "@restaurant-os/database";
import { AuthController } from "./auth/auth.controller";
import { AuthService } from "./auth/auth.service";
import { HealthController } from "./health.controller";
import { InventoryController } from "./inventory/inventory.controller";
import { InventoryService } from "./inventory/inventory.service";
import { KitchenController } from "./kitchen/kitchen.controller";
import { KitchenGateway } from "./kitchen/kitchen.gateway";
import { KitchenService } from "./kitchen/kitchen.service";
import { MenuController } from "./menu/menu.controller";
import { MenuService } from "./menu/menu.service";
import { OnboardingController } from "./onboarding/onboarding.controller";
import { OnboardingService } from "./onboarding/onboarding.service";
import { OperationsController } from "./operations/operations.controller";
import { OperationsService } from "./operations/operations.service";
import { PosBillingService } from "./pos/pos-billing.service";
import { PosController } from "./pos/pos.controller";
import { RegisterShiftService } from "./pos/register-shift.service";
import { SyncController } from "./sync/sync.controller";
import { SyncService } from "./sync/sync.service";
import { AuditLogService } from "./security/audit-log.service";
import { CsrfGuard } from "./security/csrf.guard";
import { RateLimiterService } from "./security/rate-limiter.service";
import { StructuredLogger } from "./security/structured-logger.service";
import { PermissionsGuard, TenantAuthGuard } from "./security/tenant-auth.guard";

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
  ],
})
export class AppModule {}
