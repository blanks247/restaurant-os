import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import type { Request } from "express";
import { PERMISSIONS } from "@restaurant-os/types";
import {
  PermissionsGuard,
  RequirePermissions,
  TenantAuthGuard,
  type TenantAuthenticatedRequest,
} from "../security/tenant-auth.guard";
import {
  AddOrderItemsDto,
  CancelOrderDto,
  CapturePaymentDto,
  CashMovementDto,
  CloseShiftDto,
  CreateOrderDto,
  FinalizeBillDto,
  MergeOrdersDto,
  OpenShiftDto,
  RefundBillDto,
  ReplaceBillItemDto,
  SplitOrderDto,
  VoidBillDto,
} from "./pos.dto";
import { PosBillingService } from "./pos-billing.service";
import { RegisterShiftService } from "./register-shift.service";

@Controller("api/v1")
@UseGuards(TenantAuthGuard, PermissionsGuard)
export class PosController {
  constructor(
    private readonly shiftService: RegisterShiftService,
    private readonly billingService: PosBillingService,
  ) {}

  // --- CASH REGISTER SHIFTS ---

  @Get("shifts")
  @RequirePermissions(PERMISSIONS.SHIFT_MANAGE)
  async listShifts(
    @Query("outletId") queryOutletId: string,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return { data: await this.shiftService.listShifts(req.user!, outletId) };
  }

  @Post("shifts/open")
  @RequirePermissions(PERMISSIONS.SHIFT_MANAGE)
  async openShift(
    @Body() dto: OpenShiftDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return { data: await this.shiftService.openShift(req.user!, dto, req.ip) };
  }

  @Post("shifts/:id/cash-movement")
  @RequirePermissions(PERMISSIONS.SHIFT_MANAGE)
  async cashMovement(
    @Param("id") shiftId: string,
    @Body() dto: CashMovementDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.shiftService.recordCashMovement(
        req.user!,
        shiftId,
        dto,
        req.ip,
      ),
    };
  }

  @Post("shifts/:id/close")
  @RequirePermissions(PERMISSIONS.SHIFT_MANAGE)
  async closeShift(
    @Param("id") shiftId: string,
    @Body() dto: CloseShiftDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.shiftService.closeShift(req.user!, shiftId, dto, req.ip),
    };
  }

  // --- ORDERS, BILLS, PAYMENTS, VOIDS & REFUNDS ---

  @Get("orders")
  @RequirePermissions(PERMISSIONS.POS_ORDER_CREATE)
  async listOrders(
    @Query("outletId") queryOutletId: string,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return { data: await this.billingService.listRecentOrders(req.user!, outletId) };
  }

  @Post("orders")
  @RequirePermissions(PERMISSIONS.POS_ORDER_CREATE)
  async createOrder(
    @Body() dto: CreateOrderDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.billingService.createOrder(req.user!, dto, req.ip),
    };
  }

  @Patch("orders/:id/hold")
  @RequirePermissions(PERMISSIONS.POS_ORDER_CREATE)
  async holdOrder(
    @Param("id") orderId: string,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return { data: await this.billingService.setHoldStatus(req.user!, orderId, true) };
  }

  @Patch("orders/:id/resume")
  @RequirePermissions(PERMISSIONS.POS_ORDER_CREATE)
  async resumeOrder(
    @Param("id") orderId: string,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return { data: await this.billingService.setHoldStatus(req.user!, orderId, false) };
  }

  @Post("orders/:id/items")
  @RequirePermissions(PERMISSIONS.POS_ORDER_CREATE)
  async addOrderItems(
    @Param("id") orderId: string,
    @Body() dto: AddOrderItemsDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.billingService.addOrderItems(req.user!, orderId, dto, req.ip),
    };
  }

  @Post("orders/:id/dispatch-kot")
  @RequirePermissions(PERMISSIONS.POS_ORDER_CREATE)
  async dispatchKot(
    @Param("id") orderId: string,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.billingService.dispatchKotForOrder(req.user!, orderId, req.ip),
    };
  }

  @Delete("orders/:id")
  @RequirePermissions(PERMISSIONS.POS_ORDER_CREATE)
  async cancelOrder(
    @Param("id") orderId: string,
    @Body() dto: CancelOrderDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.billingService.cancelOrder(req.user!, orderId, dto, req.ip),
    };
  }

  @Post("orders/:id/split")
  @RequirePermissions(PERMISSIONS.POS_BILL_FINALIZE)
  async splitOrder(
    @Param("id") orderId: string,
    @Body() dto: SplitOrderDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.billingService.splitOrder(req.user!, orderId, dto, req.ip),
    };
  }

  @Post("orders/merge")
  @RequirePermissions(PERMISSIONS.POS_BILL_FINALIZE)
  async mergeOrders(
    @Body() dto: MergeOrdersDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.billingService.mergeOrders(req.user!, dto, req.ip),
    };
  }

  @Post("orders/:id/finalize-bill")
  @RequirePermissions(PERMISSIONS.POS_BILL_FINALIZE)
  async finalizeBill(
    @Param("id") orderId: string,
    @Body() dto: FinalizeBillDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.billingService.finalizeBill(req.user!, orderId, dto, req.ip),
    };
  }

  @Post("bills/:id/payments")
  @RequirePermissions(PERMISSIONS.POS_PAYMENT_CAPTURE)
  async capturePayment(
    @Param("id") billId: string,
    @Body() dto: CapturePaymentDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.billingService.capturePayment(req.user!, billId, dto, req.ip),
    };
  }

  @Post("bills/:id/void")
  @RequirePermissions(PERMISSIONS.POS_BILL_FINALIZE)
  async voidBill(
    @Param("id") billId: string,
    @Body() dto: VoidBillDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.billingService.voidBill(req.user!, billId, dto, req.ip),
    };
  }

  @Post("bills/:id/refund")
  @RequirePermissions(PERMISSIONS.POS_PAYMENT_CAPTURE)
  async refundBill(
    @Param("id") billId: string,
    @Body() dto: RefundBillDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.billingService.refundBill(req.user!, billId, dto, req.ip),
    };
  }

  @Post("bills/:id/replace-item")
  @RequirePermissions(PERMISSIONS.POS_PAYMENT_CAPTURE)
  async replaceBillItem(
    @Param("id") billId: string,
    @Body() dto: ReplaceBillItemDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.billingService.replaceBillItem(req.user!, billId, dto, req.ip),
    };
  }
}
