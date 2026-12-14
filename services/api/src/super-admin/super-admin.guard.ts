import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import type { Request } from "express";
import * as jwt from "jsonwebtoken";

export interface AuthenticatedSuperAdmin {
  superAdminId: string;
  email: string;
  fullName: string;
  scope: "SUPER_ADMIN";
}

export function getSuperAdminJwtSecret(): string {
  return (
    process.env.SUPER_ADMIN_JWT_SECRET ??
    `${process.env.JWT_ACCESS_SECRET ?? "dev-only-jwt-secret"}-super-admin-isolated`
  );
}

@Injectable()
export class SuperAdminAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      throw new UnauthorizedException({
        code: "SUPER_ADMIN_AUTH_REQUIRED",
        message: "Super Admin Bearer token is required.",
      });
    }

    const token = authHeader.slice(7).trim();
    try {
      const payload = jwt.verify(token, getSuperAdminJwtSecret(), {
        audience: "restaurantos-super-admin",
      }) as Partial<AuthenticatedSuperAdmin>;

      if (payload.scope !== "SUPER_ADMIN" || !payload.superAdminId || !payload.email) {
        throw new UnauthorizedException("Invalid Super Admin token scope.");
      }

      (req as Request & { superAdmin?: AuthenticatedSuperAdmin }).superAdmin = {
        superAdminId: payload.superAdminId,
        email: payload.email,
        fullName: payload.fullName ?? "Super Admin",
        scope: "SUPER_ADMIN",
      };
      return true;
    } catch {
      throw new UnauthorizedException({
        code: "SUPER_ADMIN_TOKEN_INVALID",
        message: "Invalid or expired Super Admin token.",
      });
    }
  }
}

export const CurrentSuperAdmin = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedSuperAdmin => {
    const req = ctx
      .switchToHttp()
      .getRequest<Request & { superAdmin?: AuthenticatedSuperAdmin }>();
    if (!req.superAdmin) {
      throw new UnauthorizedException("Super Admin context missing.");
    }
    return req.superAdmin;
  },
);
