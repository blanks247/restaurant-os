import { Body, Controller, Get, Post, Req, UseGuards } from "@nestjs/common";
import { PERMISSIONS } from "@restaurant-os/types";
import {
  PermissionsGuard,
  RequirePermissions,
  TenantAuthGuard,
  type TenantAuthenticatedRequest,
} from "../security/tenant-auth.guard";
import { AskAiAssistantDto } from "./ai-assistant.dto";
import { AiAssistantService } from "./ai-assistant.service";

@Controller("api/v1/ai-assistant")
@UseGuards(TenantAuthGuard, PermissionsGuard)
export class AiAssistantController {
  constructor(private readonly aiService: AiAssistantService) {}

  @Get("status")
  @RequirePermissions(PERMISSIONS.FINANCE_REPORTS_READ)
  getStatus() {
    return { data: this.aiService.getProviderStatus() };
  }

  @Post("ask")
  @RequirePermissions(PERMISSIONS.FINANCE_REPORTS_READ)
  async ask(
    @Req() req: TenantAuthenticatedRequest,
    @Body() dto: AskAiAssistantDto,
  ) {
    return { data: await this.aiService.ask(req.user!, dto) };
  }

  @Get("conversations")
  @RequirePermissions(PERMISSIONS.FINANCE_REPORTS_READ)
  async listConversations(@Req() req: TenantAuthenticatedRequest) {
    return { data: await this.aiService.listConversations(req.user!) };
  }
}
