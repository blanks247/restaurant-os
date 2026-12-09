import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Response } from "express";
import { PERMISSIONS } from "@restaurant-os/types";
import {
  PermissionsGuard,
  RequirePermissions,
  TenantAuthGuard,
  type TenantAuthenticatedRequest,
} from "../security/tenant-auth.guard";
import {
  CancelPurchaseOrderDto,
  CreateGrnDto,
  CreatePurchaseOrderDto,
  CreatePurchaseReturnDto,
  CreateSupplierDto,
  CreateSupplierInvoiceDto,
  MapSupplierItemDto,
  RecordSupplierPaymentDto,
} from "./procurement.dto";
import { PoPdfService } from "./po-pdf.service";
import { ProcurementService } from "./procurement.service";

@Controller("api/v1")
@UseGuards(TenantAuthGuard, PermissionsGuard)
export class ProcurementController {
  constructor(
    private readonly procurementService: ProcurementService,
    private readonly poPdfService: PoPdfService,
  ) {}

  // Suppliers
  @Get("suppliers")
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  async listSuppliers(@Req() req: TenantAuthenticatedRequest) {
    return { data: await this.procurementService.listSuppliers(req.user!) };
  }

  @Post("suppliers")
  @RequirePermissions(PERMISSIONS.PURCHASE_MANAGE)
  async createSupplier(
    @Body() dto: CreateSupplierDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return { data: await this.procurementService.createSupplier(req.user!, dto) };
  }

  @Post("suppliers/:supplierId/items")
  @RequirePermissions(PERMISSIONS.PURCHASE_MANAGE)
  async mapSupplierItem(
    @Param("supplierId") supplierId: string,
    @Body() dto: MapSupplierItemDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.procurementService.mapSupplierItem(
        req.user!,
        supplierId,
        dto,
      ),
    };
  }

  @Get("suppliers/compare-prices")
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  async compareSupplierPrices(
    @Query("itemId") itemId: string,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.procurementService.compareSupplierPrices(req.user!, itemId),
    };
  }

  @Get("suppliers/:supplierId/ledger")
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  async getSupplierLedger(
    @Param("supplierId") supplierId: string,
    @Query("outletId") outletId: string | undefined,
    @Query("entryType") entryType: "INVOICE" | "PAYMENT" | "RETURN" | undefined,
    @Query("cursor") cursor: string | undefined,
    @Query("limit") limit: string | undefined,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.procurementService.getSupplierLedger(req.user!, supplierId, {
        outletId: outletId || undefined,
        entryType: entryType || undefined,
        cursor: cursor || undefined,
        limit: limit ? Number(limit) : undefined,
      }),
    };
  }

  // Purchase Orders
  @Get("purchase-orders")
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  async listPurchaseOrders(
    @Query("outletId") queryOutletId: string,
    @Query("status") status: string | undefined,
    @Query("supplierId") supplierId: string | undefined,
    @Query("cursor") cursor: string | undefined,
    @Query("limit") limit: string | undefined,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return {
      data: await this.procurementService.listPurchaseOrders(req.user!, outletId, {
        status: status || undefined,
        supplierId: supplierId || undefined,
        cursor: cursor || undefined,
        limit: limit ? Number(limit) : undefined,
      }),
    };
  }

  @Post("purchase-orders")
  @RequirePermissions(PERMISSIONS.PURCHASE_MANAGE)
  async createPurchaseOrder(
    @Body() dto: CreatePurchaseOrderDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.procurementService.createPurchaseOrder(req.user!, dto),
    };
  }

  @Post("purchase-orders/:poId/submit")
  @RequirePermissions(PERMISSIONS.PURCHASE_MANAGE)
  async submitPurchaseOrder(
    @Param("poId") poId: string,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.procurementService.submitPurchaseOrder(req.user!, poId),
    };
  }

  @Post("purchase-orders/:poId/approve")
  @RequirePermissions(PERMISSIONS.PURCHASE_APPROVE)
  async approvePurchaseOrder(
    @Param("poId") poId: string,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.procurementService.approvePurchaseOrder(req.user!, poId),
    };
  }

  @Post("purchase-orders/:poId/cancel")
  @RequirePermissions(PERMISSIONS.PURCHASE_APPROVE)
  async cancelPurchaseOrder(
    @Param("poId") poId: string,
    @Body() dto: CancelPurchaseOrderDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.procurementService.cancelPurchaseOrder(req.user!, poId, dto),
    };
  }

  @Get("purchase-orders/:poId/pdf")
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  async downloadPurchaseOrderPdf(
    @Param("poId") poId: string,
    @Req() req: TenantAuthenticatedRequest,
    @Res() res: Response,
  ) {
    const { buffer, filename } = await this.poPdfService.generatePurchaseOrderPdf(
      req.user!,
      poId,
    );
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Content-Length", String(buffer.length));
    res.send(buffer);
  }

  // Goods Received Notes (GRN)
  @Get("grn")
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  async listGrns(
    @Query("outletId") queryOutletId: string,
    @Query("supplierId") supplierId: string | undefined,
    @Query("purchaseOrderId") purchaseOrderId: string | undefined,
    @Query("cursor") cursor: string | undefined,
    @Query("limit") limit: string | undefined,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return {
      data: await this.procurementService.listGrns(req.user!, outletId, {
        supplierId: supplierId || undefined,
        purchaseOrderId: purchaseOrderId || undefined,
        cursor: cursor || undefined,
        limit: limit ? Number(limit) : undefined,
      }),
    };
  }

  @Post("grn")
  @RequirePermissions(PERMISSIONS.PURCHASE_MANAGE)
  async createGrn(
    @Body() dto: CreateGrnDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return { data: await this.procurementService.createGrn(req.user!, dto) };
  }

  // Supplier Invoices
  @Get("supplier-invoices")
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  async listSupplierInvoices(
    @Query("outletId") queryOutletId: string,
    @Query("status") status: string | undefined,
    @Query("supplierId") supplierId: string | undefined,
    @Query("cursor") cursor: string | undefined,
    @Query("limit") limit: string | undefined,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return {
      data: await this.procurementService.listSupplierInvoices(req.user!, outletId, {
        status: status || undefined,
        supplierId: supplierId || undefined,
        cursor: cursor || undefined,
        limit: limit ? Number(limit) : undefined,
      }),
    };
  }

  @Post("supplier-invoices")
  @RequirePermissions(PERMISSIONS.PURCHASE_MANAGE)
  async createSupplierInvoice(
    @Body() dto: CreateSupplierInvoiceDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.procurementService.createSupplierInvoice(req.user!, dto),
    };
  }

  // Supplier Payments
  @Get("supplier-payments")
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  async listSupplierPayments(
    @Query("outletId") queryOutletId: string,
    @Query("supplierId") supplierId: string | undefined,
    @Query("method") method: string | undefined,
    @Query("cursor") cursor: string | undefined,
    @Query("limit") limit: string | undefined,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return {
      data: await this.procurementService.listSupplierPayments(req.user!, outletId, {
        supplierId: supplierId || undefined,
        method: method || undefined,
        cursor: cursor || undefined,
        limit: limit ? Number(limit) : undefined,
      }),
    };
  }

  @Post("supplier-payments")
  @RequirePermissions(PERMISSIONS.PURCHASE_APPROVE)
  async recordSupplierPayment(
    @Body() dto: RecordSupplierPaymentDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.procurementService.recordSupplierPayment(req.user!, dto),
    };
  }

  // Purchase Returns
  @Get("purchase-returns")
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  async listPurchaseReturns(
    @Query("outletId") queryOutletId: string,
    @Query("supplierId") supplierId: string | undefined,
    @Query("cursor") cursor: string | undefined,
    @Query("limit") limit: string | undefined,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return {
      data: await this.procurementService.listPurchaseReturns(req.user!, outletId, {
        supplierId: supplierId || undefined,
        cursor: cursor || undefined,
        limit: limit ? Number(limit) : undefined,
      }),
    };
  }

  @Post("purchase-returns")
  @RequirePermissions(PERMISSIONS.PURCHASE_APPROVE)
  async createPurchaseReturn(
    @Body() dto: CreatePurchaseReturnDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.procurementService.createPurchaseReturn(req.user!, dto),
    };
  }

  // Smart Reorder Intelligence
  @Get("reorder-suggestions")
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  async getReorderSuggestions(
    @Query("outletId") queryOutletId: string,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return {
      data: await this.procurementService.getReorderSuggestions(req.user!, outletId),
    };
  }
}
