import { Module } from "@nestjs/common";
import { HealthController } from "./health.controller";
import { PermissionsGuard, TenantAuthGuard } from "./security/tenant-auth.guard";

@Module({
  controllers: [HealthController],
  providers: [TenantAuthGuard, PermissionsGuard],
})
export class AppModule {}
