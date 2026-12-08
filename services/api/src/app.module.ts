import { Module } from "@nestjs/common";
import { PrismaClient } from "@restaurant-os/database";
import { AuthController } from "./auth/auth.controller";
import { AuthService } from "./auth/auth.service";
import { HealthController } from "./health.controller";
import { AuditLogService } from "./security/audit-log.service";
import { CsrfGuard } from "./security/csrf.guard";
import { RateLimiterService } from "./security/rate-limiter.service";
import { StructuredLogger } from "./security/structured-logger.service";
import { PermissionsGuard, TenantAuthGuard } from "./security/tenant-auth.guard";

@Module({
  controllers: [HealthController, AuthController],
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
    AuthService,
  ],
})
export class AppModule {}
