import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { PERMISSIONS } from "@restaurant-os/types";
import { OnlineOrderingService } from "../online-ordering/online-ordering.service";
import {
  PermissionsGuard,
  RequirePermissions,
  TenantAuthGuard,
  type TenantAuthenticatedRequest,
} from "../security/tenant-auth.guard";
import {
  IntegrationsService,
  type OrderingPartnerChannel,
} from "./integrations.service";

@Controller("api/v1/integrations")
@UseGuards(TenantAuthGuard, PermissionsGuard)
export class IntegrationsController {
  constructor(
    private readonly integrations: IntegrationsService,
    private readonly onlineOrdering: OnlineOrderingService,
  ) {}

  @Get("configs")
  @RequirePermissions(PERMISSIONS.TENANT_SETTINGS_READ)
  async listConfigs(@Req() req: TenantAuthenticatedRequest) {
    return { data: await this.integrations.listConfigs(req.user!) };
  }

  @Put("configs")
  @RequirePermissions(PERMISSIONS.TENANT_SETTINGS_WRITE)
  async upsertConfig(
    @Body()
    dto: {
      channel: "RAZORPAY" | "SWIGGY" | "ZOMATO" | "ONDC" | "WHATSAPP";
      status?: "NOT_CONFIGURED" | "SANDBOX" | "AWAITING_APPROVAL" | "ACTIVE";
      commissionBps?: number;
      outletMappings?: Record<string, string>;
    },
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return { data: await this.integrations.upsertConfig(req.user!, dto) };
  }

  @Get("events")
  @RequirePermissions(PERMISSIONS.AUDIT_LOGS_READ)
  async listEvents(
    @Query("channel") channel: string | undefined,
    @Query("cursor") cursor: string | undefined,
    @Query("limit") limit: string | undefined,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.integrations.listEventLogs(req.user!, {
        channel: channel || undefined,
        cursor: cursor || undefined,
        limit: limit ? Number(limit) : undefined,
      }),
    };
  }

  @Get("notifications")
  @RequirePermissions(PERMISSIONS.AUDIT_LOGS_READ)
  async listNotifications(
    @Query("cursor") cursor: string | undefined,
    @Query("limit") limit: string | undefined,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.integrations.listNotificationLogs(req.user!, {
        cursor: cursor || undefined,
        limit: limit ? Number(limit) : undefined,
      }),
    };
  }

  @Post(":channel/simulate-webhook")
  @RequirePermissions(PERMISSIONS.TENANT_SETTINGS_WRITE)
  async ingestPartnerOrder(
    @Param("channel") channel: OrderingPartnerChannel,
    @Headers("x-partner-signature") signature: string,
    @Body()
    body: {
      outletId: string;
      externalOrderId: string;
      customerName: string;
      customerPhone: string;
      items: Array<{ productId: string; quantity: number }>;
    },
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.onlineOrdering.ingestPartnerOrderWebhook(
        req.user!,
        channel,
        {
          rawBody: JSON.stringify(body),
          signature: signature || "",
          ...body,
        },
      ),
    };
  }
}
