import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Request, Response } from "express";
import {
  CSRF_COOKIE_NAME,
  CsrfGuard,
  generateCsrfToken,
} from "../security/csrf.guard";
import {
  TenantAuthGuard,
  type TenantAuthenticatedRequest,
} from "../security/tenant-auth.guard";
import {
  LoginDto,
  PinSwitchDto,
  RegisterTenantDto,
  UpdateLocaleDto,
} from "./auth.dto";
import { AuthService } from "./auth.service";

const REFRESH_COOKIE_NAME = "ros_refresh";

@Controller("api/v1")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  private resolveCookiePolicy(): {
    secure: boolean;
    sameSite: "strict" | "lax" | "none";
  } {
    const isProd = process.env.NODE_ENV === "production";
    const configured = (process.env.COOKIE_SAME_SITE ?? "strict").toLowerCase();
    const sameSite: "strict" | "lax" | "none" =
      configured === "none"
        ? "none"
        : configured === "lax"
          ? "lax"
          : "strict";
    // Browsers require Secure=true whenever SameSite=None
    const secure = sameSite === "none" ? true : isProd;
    return { secure, sameSite };
  }

  private setAuthCookies(res: Response, refreshToken: string): string {
    const { secure, sameSite } = this.resolveCookiePolicy();
    const csrfToken = generateCsrfToken();

    res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
      httpOnly: true,
      secure,
      sameSite,
      path: "/api/v1/auth",
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });

    // Readable by frontend JS for Double-Submit CSRF header (`X-CSRF-Token`)
    res.cookie(CSRF_COOKIE_NAME, csrfToken, {
      httpOnly: false,
      secure,
      sameSite,
      path: "/",
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });

    return csrfToken;
  }

  private clearAuthCookies(res: Response): void {
    const { secure, sameSite } = this.resolveCookiePolicy();
    res.clearCookie(REFRESH_COOKIE_NAME, {
      path: "/api/v1/auth",
      httpOnly: true,
      secure,
      sameSite,
    });
    res.clearCookie(CSRF_COOKIE_NAME, {
      path: "/",
      httpOnly: false,
      secure,
      sameSite,
    });
  }

  @Post("auth/register")
  async register(
    @Body() dto: RegisterTenantDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const bundle = await this.authService.register(dto, req.ip);
    const csrfToken = this.setAuthCookies(res, bundle.refreshToken);
    return {
      data: {
        accessToken: bundle.accessToken,
        csrfToken,
        user: bundle.user,
      },
    };
  }

  @Post("auth/login")
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const bundle = await this.authService.login(dto, req.ip);
    const csrfToken = this.setAuthCookies(res, bundle.refreshToken);
    return {
      data: {
        accessToken: bundle.accessToken,
        csrfToken,
        user: bundle.user,
      },
    };
  }

  @Post("auth/refresh")
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const rawRefresh = (req.cookies as Record<string, string> | undefined)?.[
      REFRESH_COOKIE_NAME
    ];
    const bundle = await this.authService.refresh(rawRefresh ?? "", req.ip);
    const csrfToken = this.setAuthCookies(res, bundle.refreshToken);
    return {
      data: {
        accessToken: bundle.accessToken,
        csrfToken,
        user: bundle.user,
      },
    };
  }

  @Post("auth/logout")
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  async logout(
    @Req() req: Request & TenantAuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const rawRefresh = (req.cookies as Record<string, string> | undefined)?.[
      REFRESH_COOKIE_NAME
    ];
    await this.authService.logout(rawRefresh, req.user, req.ip);
    this.clearAuthCookies(res);
    return { data: { loggedOut: true } };
  }

  @Post("auth/pin-switch")
  @HttpCode(HttpStatus.OK)
  @UseGuards(TenantAuthGuard)
  async pinSwitch(
    @Body() dto: PinSwitchDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    const result = await this.authService.pinSwitch(req.user!, dto, req.ip);
    return { data: result };
  }

  @Patch("users/me/locale")
  @UseGuards(TenantAuthGuard)
  async updateLocale(
    @Body() dto: UpdateLocaleDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const result = await this.authService.updateLocale(
      req.user!,
      dto.preferredLocale,
    );
    return { data: result };
  }
}
