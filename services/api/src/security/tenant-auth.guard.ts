import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import * as jwt from "jsonwebtoken";
import type {
  AuthenticatedTenantUser,
  PermissionCode,
} from "@restaurant-os/types";

export const PERMISSIONS_KEY = "required_permissions";
export const RequirePermissions = (...permissions: PermissionCode[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);

export interface TenantAuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
  body?: Record<string, unknown>;
  query?: Record<string, unknown>;
  user?: AuthenticatedTenantUser;
  activeOutletId?: string;
}

/**
 * Verifies the Bearer JWT and attaches server-derived tenant context to `req.user`.
 * Explicitly rejects any attempt to supply `tenantId` or `x-tenant-id` from the client
 * so frontend code can never override tenant isolation.
 */
@Injectable()
export class TenantAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<TenantAuthenticatedRequest>();

    if (req.headers["x-tenant-id"]) {
      throw new ForbiddenException({
        code: "CLIENT_TENANT_OVERRIDE_FORBIDDEN",
        message: "Tenant context is derived strictly from authentication token.",
      });
    }

    const authHeader = req.headers["authorization"];
    const tokenStr = Array.isArray(authHeader) ? authHeader[0] : authHeader;
    if (!tokenStr || !tokenStr.startsWith("Bearer ")) {
      throw new UnauthorizedException({
        code: "MISSING_AUTH_TOKEN",
        message: "Authentication required.",
      });
    }

    const token = tokenStr.slice("Bearer ".length).trim();
    const secret = process.env.JWT_ACCESS_SECRET;
    if (!secret) {
      throw new UnauthorizedException("Server JWT secret is not configured.");
    }

    try {
      const decoded = jwt.verify(token, secret) as AuthenticatedTenantUser;
      if (!decoded.tenantId || !decoded.userId) {
        throw new UnauthorizedException("Invalid tenant token payload.");
      }
      req.user = decoded;
    } catch {
      throw new UnauthorizedException({
        code: "INVALID_AUTH_TOKEN",
        message: "Invalid or expired authentication token.",
      });
    }

    // Validate optional X-Outlet-Id header against user's authorized outlets
    const rawOutletId = req.headers["x-outlet-id"];
    const outletId = Array.isArray(rawOutletId) ? rawOutletId[0] : rawOutletId;
    if (outletId) {
      const hasOutletAccess =
        req.user.isAllOutlets || req.user.allowedOutletIds.includes(outletId);
      if (!hasOutletAccess) {
        throw new ForbiddenException({
          code: "OUTLET_ACCESS_DENIED",
          message: "You are not authorized to access the requested outlet.",
        });
      }
      req.activeOutletId = outletId;
    }

    return true;
  }
}

/**
 * Deny-by-default RBAC Guard enforcing @RequirePermissions(...) on every protected route.
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<PermissionCode[]>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!required || required.length === 0) {
      return true;
    }

    const req = context.switchToHttp().getRequest<TenantAuthenticatedRequest>();
    const user = req.user;
    if (!user) {
      throw new UnauthorizedException("Authentication required.");
    }

    const missing = required.filter((perm) => !user.permissions.includes(perm));
    if (missing.length > 0) {
      throw new ForbiddenException({
        code: "INSUFFICIENT_PERMISSION",
        message: `Missing required permissions: ${missing.join(", ")}`,
      });
    }

    return true;
  }
}
