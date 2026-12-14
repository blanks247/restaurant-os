import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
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
  CreateExpenseDto,
  type ExpenseCategoryDto,
  VoidExpenseDto,
} from "./finance.dto";
import { FinanceService } from "./finance.service";

@Controller("api/v1/finance")
@UseGuards(TenantAuthGuard, PermissionsGuard)
export class FinanceController {
  constructor(private readonly financeService: FinanceService) {}

  @Post("expenses")
  @RequirePermissions(PERMISSIONS.EXPENSE_WRITE)
  async createExpense(
    @Req() req: TenantAuthenticatedRequest,
    @Body() dto: CreateExpenseDto,
  ) {
    return { data: await this.financeService.createExpense(req.user!, dto) };
  }

  @Get("expenses")
  @RequirePermissions(PERMISSIONS.EXPENSE_READ)
  async listExpenses(
    @Req() req: TenantAuthenticatedRequest,
    @Query("outletId") outletId?: string,
    @Query("category") category?: ExpenseCategoryDto,
    @Query("status") status?: "ACTIVE" | "VOIDED",
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    return {
      data: await this.financeService.listExpenses(req.user!, {
        outletId,
        category,
        status,
        from,
        to,
        cursor,
        limit: limit ? Number(limit) : undefined,
      }),
    };
  }

  @Post("expenses/:id/void")
  @RequirePermissions(PERMISSIONS.EXPENSE_WRITE)
  async voidExpense(
    @Req() req: TenantAuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: VoidExpenseDto,
  ) {
    return { data: await this.financeService.voidExpense(req.user!, id, dto) };
  }

  @Get("pnl")
  @RequirePermissions(PERMISSIONS.FINANCE_REPORTS_READ)
  async getPnl(
    @Req() req: TenantAuthenticatedRequest,
    @Query("outletId") outletId?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    return {
      data: await this.financeService.getPnlEstimate(req.user!, { outletId, from, to }),
    };
  }

  @Get("cash-flow")
  @RequirePermissions(PERMISSIONS.FINANCE_REPORTS_READ)
  async getCashFlow(
    @Req() req: TenantAuthenticatedRequest,
    @Query("outletId") outletId?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    return {
      data: await this.financeService.getCashFlow(req.user!, { outletId, from, to }),
    };
  }

  @Get("gst-summary")
  @RequirePermissions(PERMISSIONS.FINANCE_REPORTS_READ)
  async getGstSummary(
    @Req() req: TenantAuthenticatedRequest,
    @Query("outletId") outletId?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    return {
      data: await this.financeService.getGstSummary(req.user!, { outletId, from, to }),
    };
  }

  @Get("export-csv")
  @RequirePermissions(PERMISSIONS.FINANCE_REPORTS_READ)
  async exportCsv(
    @Req() req: TenantAuthenticatedRequest,
    @Res() res: Response,
    @Query("outletId") outletId?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    const { filename, csv } = await this.financeService.exportAccountingCsv(
      req.user!,
      {
        outletId,
        from,
        to,
      },
    );
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(csv);
  }
}
