import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { PERMISSIONS } from "@restaurant-os/types";
import {
  PermissionsGuard,
  RequirePermissions,
  TenantAuthGuard,
  type TenantAuthenticatedRequest,
} from "../security/tenant-auth.guard";
import {
  AddBatchDto,
  AddUnitConversionDto,
  ApproveStockCountDto,
  CancelTransferDto,
  CreateInventoryItemDto,
  CreateStockCountDto,
  CreateStockTransferDto,
  DispatchTransferDto,
  LogWastageDto,
  OpeningStockDto,
  ReceiveTransferDto,
  StockAdjustmentDto,
  UpdateInventoryItemDto,
  UpdateNegativeStockSettingDto,
} from "./inventory.dto";
import { InventoryService } from "./inventory.service";

@Controller("api/v1/inventory")
@UseGuards(TenantAuthGuard, PermissionsGuard)
export class InventoryController {
  constructor(private readonly inventoryService: InventoryService) {}

  @Patch("settings/negative-stock")
  @RequirePermissions(PERMISSIONS.TENANT_SETTINGS_WRITE)
  async updateNegativeStockSetting(
    @Body() dto: UpdateNegativeStockSettingDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.inventoryService.updateNegativeStockSetting(req.user!, dto),
    };
  }

  @Get("items")
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  async listItems(
    @Query("outletId") queryOutletId: string,
    @Query("itemType") itemType: "RAW_MATERIAL" | "PACKAGING" | "SEMI_FINISHED" | undefined,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return {
      data: await this.inventoryService.listItemsWithBalances(
        req.user!,
        outletId,
        itemType,
      ),
    };
  }

  @Post("items")
  @RequirePermissions(PERMISSIONS.INVENTORY_WRITE)
  async createItem(
    @Body() dto: CreateInventoryItemDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.inventoryService.createItem(req.user!, dto),
    };
  }

  @Patch("items/:itemId")
  @RequirePermissions(PERMISSIONS.INVENTORY_WRITE)
  async updateItem(
    @Param("itemId") itemId: string,
    @Body() dto: UpdateInventoryItemDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.inventoryService.updateItem(req.user!, itemId, dto),
    };
  }

  @Post("items/:itemId/unit-conversions")
  @RequirePermissions(PERMISSIONS.INVENTORY_WRITE)
  async addUnitConversion(
    @Param("itemId") itemId: string,
    @Body() dto: AddUnitConversionDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.inventoryService.addUnitConversion(req.user!, itemId, dto),
    };
  }

  @Post("opening-stock")
  @RequirePermissions(PERMISSIONS.INVENTORY_WRITE)
  async recordOpeningStock(
    @Body() dto: OpeningStockDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.inventoryService.recordOpeningStock(req.user!, dto),
    };
  }

  @Post("adjustments")
  @RequirePermissions(PERMISSIONS.INVENTORY_APPROVE)
  async recordAdjustment(
    @Body() dto: StockAdjustmentDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.inventoryService.recordAdjustment(req.user!, dto),
    };
  }

  @Get("batches")
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  async listBatches(
    @Query("outletId") queryOutletId: string,
    @Query("expiringWithinDays") expiringWithinDays: string | undefined,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    const days = expiringWithinDays ? Number(expiringWithinDays) : undefined;
    return {
      data: await this.inventoryService.listBatches(
        req.user!,
        outletId,
        Number.isFinite(days) ? days : undefined,
      ),
    };
  }

  @Post("batches")
  @RequirePermissions(PERMISSIONS.INVENTORY_WRITE)
  async addBatch(
    @Body() dto: AddBatchDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.inventoryService.addBatch(req.user!, dto),
    };
  }

  @Get("wastage")
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  async listWastage(
    @Query("outletId") queryOutletId: string,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return {
      data: await this.inventoryService.listWastage(req.user!, outletId),
    };
  }

  @Post("wastage")
  @RequirePermissions(PERMISSIONS.INVENTORY_WRITE)
  async logWastage(
    @Body() dto: LogWastageDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.inventoryService.logWastage(req.user!, dto),
    };
  }

  @Get("counts")
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  async listStockCounts(
    @Query("outletId") queryOutletId: string,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return {
      data: await this.inventoryService.listStockCounts(req.user!, outletId),
    };
  }

  @Post("counts")
  @RequirePermissions(PERMISSIONS.INVENTORY_WRITE)
  async createStockCount(
    @Body() dto: CreateStockCountDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.inventoryService.createStockCount(req.user!, dto),
    };
  }

  @Post("counts/:countId/approve")
  @RequirePermissions(PERMISSIONS.INVENTORY_APPROVE)
  async approveStockCount(
    @Param("countId") countId: string,
    @Body() dto: ApproveStockCountDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.inventoryService.approveStockCount(req.user!, countId, dto),
    };
  }

  @Get("transfers")
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  async listTransfers(
    @Query("outletId") queryOutletId: string,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return {
      data: await this.inventoryService.listTransfers(req.user!, outletId),
    };
  }

  @Post("transfers")
  @RequirePermissions(PERMISSIONS.INVENTORY_WRITE)
  async createTransfer(
    @Body() dto: CreateStockTransferDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.inventoryService.createTransfer(req.user!, dto),
    };
  }

  @Post("transfers/:transferId/dispatch")
  @RequirePermissions(PERMISSIONS.INVENTORY_APPROVE)
  async dispatchTransfer(
    @Param("transferId") transferId: string,
    @Body() dto: DispatchTransferDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.inventoryService.dispatchTransfer(req.user!, transferId, dto),
    };
  }

  @Post("transfers/:transferId/receive")
  @RequirePermissions(PERMISSIONS.INVENTORY_WRITE)
  async receiveTransfer(
    @Param("transferId") transferId: string,
    @Body() dto: ReceiveTransferDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.inventoryService.receiveTransfer(req.user!, transferId, dto),
    };
  }

  @Post("transfers/:transferId/cancel")
  @RequirePermissions(PERMISSIONS.INVENTORY_APPROVE)
  async cancelTransfer(
    @Param("transferId") transferId: string,
    @Body() dto: CancelTransferDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.inventoryService.cancelTransfer(req.user!, transferId, dto),
    };
  }

  @Get("movements")
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  async listMovements(
    @Query("outletId") queryOutletId: string,
    @Query("itemId") itemId: string | undefined,
    @Query("movementType") movementType: string | undefined,
    @Query("cursor") cursor: string | undefined,
    @Query("limit") limit: string | undefined,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return {
      data: await this.inventoryService.listMovements(req.user!, outletId, {
        itemId: itemId || undefined,
        movementType: movementType || undefined,
        cursor: cursor || undefined,
        limit: limit ? Number(limit) : undefined,
      }),
    };
  }

  @Get("valuation")
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  async getValuationSummary(
    @Query("outletId") queryOutletId: string,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return {
      data: await this.inventoryService.getValuationSummary(req.user!, outletId),
    };
  }

  @Get("reconcile")
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  async reconcileOutletBalances(
    @Query("outletId") queryOutletId: string,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return {
      data: await this.inventoryService.reconcileOutletBalances(req.user!, outletId),
    };
  }
}
