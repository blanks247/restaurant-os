import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { PERMISSIONS } from "@restaurant-os/types";
import { PaymentGatewayService } from "../payments/payment-gateway.service";
import {
  PermissionsGuard,
  RequirePermissions,
  TenantAuthGuard,
  type TenantAuthenticatedRequest,
} from "../security/tenant-auth.guard";
import {
  AssignDeliveryDto,
  CreateCouponDto,
  CreateDeliveryZoneDto,
  CustomerAuthDto,
  PlacePublicOrderDto,
  PlaceQrOrderDto,
  RefundOnlineOrderDto,
  UpdateOnlineOrderStatusDto,
  UpsertStorefrontConfigDto,
  VerifyOnlinePaymentDto,
} from "./online-ordering.dto";
import { OnlineOrderingService } from "./online-ordering.service";

/**
 * Public Customer-Facing Online Storefront, QR Table Menu & Payment Webhook Controller.
 * NEVER accepts client-supplied tenantId; resolves tenant strictly via narrow PostgreSQL SECURITY DEFINER lookups.
 */
@Controller("api/v1")
export class PublicOnlineOrderingController {
  constructor(
    private readonly onlineOrdering: OnlineOrderingService,
    private readonly paymentGateway: PaymentGatewayService,
  ) {}

  @Get("public/storefront/:slug")
  async getPublicStorefront(@Param("slug") slug: string) {
    return { data: await this.onlineOrdering.getPublicStorefront(slug) };
  }

  @Post("public/storefront/:slug/customers/auth")
  async customerAuth(
    @Param("slug") slug: string,
    @Body() dto: CustomerAuthDto,
  ) {
    return { data: await this.onlineOrdering.customerAuth(slug, dto) };
  }

  @Post("public/storefront/:slug/orders")
  async placePublicOrder(
    @Param("slug") slug: string,
    @Body() dto: PlacePublicOrderDto,
  ) {
    return { data: await this.onlineOrdering.placePublicOrder(slug, dto) };
  }

  @Post("public/payments/verify")
  async verifyPayment(@Body() dto: VerifyOnlinePaymentDto) {
    return { data: await this.onlineOrdering.verifyOnlinePayment(dto) };
  }

  @Post("webhooks/payments/razorpay")
  async razorpayWebhook(
    @Headers("x-razorpay-signature") signature: string,
    @Headers("x-razorpay-event-id") eventId: string,
    @Body() body: {
      event: string;
      payload?: {
        payment?: {
          entity?: { order_id?: string; id?: string; error_description?: string };
        };
      };
    },
  ) {
    const rawBody = JSON.stringify(body);
    const entity = body.payload?.payment?.entity;
    return {
      data: await this.paymentGateway.handleRazorpayWebhook({
        rawBody,
        signature: signature || "",
        eventId: eventId || `evt_${Date.now()}`,
        eventType: body.event,
        gatewayOrderId: entity?.order_id || "",
        gatewayPaymentId: entity?.id,
        failureReason: entity?.error_description,
      }),
    };
  }

  @Get("public/track/:trackingToken")
  async trackOrder(@Param("trackingToken") trackingToken: string) {
    return { data: await this.onlineOrdering.trackPublicOrder(trackingToken) };
  }

  @Get("public/qr/:qrToken")
  async getPublicQrMenu(@Param("qrToken") qrToken: string) {
    return { data: await this.onlineOrdering.getPublicQrMenu(qrToken) };
  }

  @Post("public/qr/:qrToken/orders")
  async placeQrOrder(
    @Param("qrToken") qrToken: string,
    @Body() dto: PlaceQrOrderDto,
  ) {
    return { data: await this.onlineOrdering.placeQrTableOrder(qrToken, dto) };
  }
}

/**
 * Authenticated Staff Online Order Management, Storefront Config, Delivery Zones, QR Controls & Profitability.
 */
@Controller("api/v1/online-orders")
@UseGuards(TenantAuthGuard, PermissionsGuard)
export class StaffOnlineOrderingController {
  constructor(private readonly onlineOrdering: OnlineOrderingService) {}

  @Get("storefront-config")
  @RequirePermissions(PERMISSIONS.MENU_READ)
  async getStorefrontConfig(
    @Query("outletId") queryOutletId: string,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return {
      data: await this.onlineOrdering.getStorefrontConfigForStaff(req.user!, outletId),
    };
  }

  @Put("storefront-config")
  @RequirePermissions(PERMISSIONS.TENANT_SETTINGS_WRITE)
  async upsertStorefrontConfig(
    @Body() dto: UpsertStorefrontConfigDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.onlineOrdering.upsertStorefrontConfig(req.user!, dto),
    };
  }

  @Get("coupons")
  @RequirePermissions(PERMISSIONS.MENU_READ)
  async listCoupons(@Req() req: TenantAuthenticatedRequest) {
    return { data: await this.onlineOrdering.listCoupons(req.user!) };
  }

  @Post("coupons")
  @RequirePermissions(PERMISSIONS.MENU_WRITE)
  async createCoupon(
    @Body() dto: CreateCouponDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return { data: await this.onlineOrdering.createCoupon(req.user!, dto) };
  }

  @Get("delivery-zones")
  @RequirePermissions(PERMISSIONS.MENU_READ)
  async listDeliveryZones(
    @Query("outletId") queryOutletId: string,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return {
      data: await this.onlineOrdering.listDeliveryZones(req.user!, outletId),
    };
  }

  @Post("delivery-zones")
  @RequirePermissions(PERMISSIONS.TENANT_SETTINGS_WRITE)
  async createDeliveryZone(
    @Body() dto: CreateDeliveryZoneDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.onlineOrdering.createDeliveryZone(req.user!, dto),
    };
  }

  @Post("tables/:tableId/qr/regenerate")
  @RequirePermissions(PERMISSIONS.OUTLET_MANAGE)
  async regenerateTableQr(
    @Param("tableId") tableId: string,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.onlineOrdering.regenerateTableQr(req.user!, tableId),
    };
  }

  @Post("tables/:tableId/qr/revoke")
  @RequirePermissions(PERMISSIONS.OUTLET_MANAGE)
  async revokeTableQr(
    @Param("tableId") tableId: string,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.onlineOrdering.revokeTableQr(req.user!, tableId),
    };
  }

  @Get()
  @RequirePermissions(PERMISSIONS.POS_ORDER_CREATE)
  async listOnlineOrders(
    @Query("outletId") queryOutletId: string,
    @Query("status") status: string | undefined,
    @Query("channel") channel: string | undefined,
    @Query("cursor") cursor: string | undefined,
    @Query("limit") limit: string | undefined,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return {
      data: await this.onlineOrdering.listOnlineOrders(req.user!, outletId, {
        status: status || undefined,
        channel: channel || undefined,
        cursor: cursor || undefined,
        limit: limit ? Number(limit) : undefined,
      }),
    };
  }

  @Patch(":id/status")
  @RequirePermissions(PERMISSIONS.POS_ORDER_CREATE)
  async updateStatus(
    @Param("id") id: string,
    @Body() dto: UpdateOnlineOrderStatusDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.onlineOrdering.updateOnlineOrderStatus(req.user!, id, dto),
    };
  }

  @Patch(":id/delivery")
  @RequirePermissions(PERMISSIONS.POS_ORDER_CREATE)
  async assignDelivery(
    @Param("id") id: string,
    @Body() dto: AssignDeliveryDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.onlineOrdering.assignDelivery(req.user!, id, dto),
    };
  }

  @Post(":id/refund")
  @RequirePermissions(PERMISSIONS.POS_BILL_REFUND)
  async refundOrder(
    @Param("id") id: string,
    @Body() dto: RefundOnlineOrderDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.onlineOrdering.refundOnlineOrder(req.user!, id, dto),
    };
  }

  @Get("profitability")
  @RequirePermissions(PERMISSIONS.FINANCE_REPORTS_READ)
  async getProfitability(
    @Query("outletId") queryOutletId: string,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return {
      data: await this.onlineOrdering.getOnlineProfitabilityReport(
        req.user!,
        outletId,
      ),
    };
  }
}
