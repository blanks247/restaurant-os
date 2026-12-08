import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";
import { randomBytes, timingSafeEqual } from "crypto";

export const CSRF_COOKIE_NAME = "ros_csrf";
export const CSRF_HEADER_NAME = "x-csrf-token";

export function generateCsrfToken(): string {
  return randomBytes(32).toString("hex");
}

export function verifyCsrfPair(cookieVal?: string, headerVal?: string): boolean {
  if (!cookieVal || !headerVal) return false;
  const a = Buffer.from(cookieVal, "utf8");
  const b = Buffer.from(headerVal, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Double-Submit Cookie CSRF protection guard for cookie-authenticated mutations
 * (e.g., /auth/refresh, /auth/logout).
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{
      cookies?: Record<string, string>;
      headers: Record<string, string | string[] | undefined>;
    }>();

    const cookieVal = req.cookies?.[CSRF_COOKIE_NAME];
    const rawHeader = req.headers[CSRF_HEADER_NAME];
    const headerVal = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;

    if (!verifyCsrfPair(cookieVal, headerVal)) {
      throw new ForbiddenException({
        code: "CSRF_TOKEN_INVALID",
        message: "Missing or invalid CSRF token.",
      });
    }
    return true;
  }
}
