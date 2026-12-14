import { Controller, Get, Req, ServiceUnavailableException, UseGuards } from "@nestjs/common";
import { PrismaClient } from "@restaurant-os/database";
import { PERMISSIONS } from "@restaurant-os/types";
import { RedisService } from "./redis/redis.service";
import {
  PermissionsGuard,
  RequirePermissions,
  TenantAuthGuard,
  type TenantAuthenticatedRequest,
} from "./security/tenant-auth.guard";

@Controller("api/v1")
export class HealthController {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly redisService: RedisService,
  ) {}

  @Get("health/live")
  live() {
    return {
      status: "ok",
      service: "restaurantos-api",
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }

  @Get("health/ready")
  async ready() {
    const dbStart = Date.now();
    let dbOk = false;
    try {
      await this.prisma.$queryRawUnsafe("SELECT 1");
      dbOk = true;
    } catch {
      dbOk = false;
    }
    const dbLatencyMs = Date.now() - dbStart;
    const redis = await this.redisService.ping();

    const payload = {
      status: dbOk && redis.status !== "DOWN" ? "ready" : "degraded",
      service: "restaurantos-api",
      checks: {
        database: { status: dbOk ? "UP" : "DOWN", latencyMs: dbLatencyMs },
        redis,
      },
      memoryRssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    };

    if (!dbOk) {
      throw new ServiceUnavailableException(payload);
    }
    return payload;
  }

  @Get("me")
  @UseGuards(TenantAuthGuard, PermissionsGuard)
  @RequirePermissions(PERMISSIONS.MENU_READ)
  me(@Req() req: TenantAuthenticatedRequest) {
    return {
      data: {
        userId: req.user?.userId,
        tenantId: req.user?.tenantId,
        roleCode: req.user?.roleCode,
        preferredLocale: req.user?.preferredLocale,
        activeOutletId: req.activeOutletId ?? null,
      },
    };
  }
}
