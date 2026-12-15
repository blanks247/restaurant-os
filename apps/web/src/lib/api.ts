"use client";

import type { SupportedLocale } from "@restaurant-os/types";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

const TOKEN_STORAGE_KEY = "ros_access_token";
const OUTLET_STORAGE_KEY = "ros_active_outlet_id";
const CSRF_STORAGE_KEY = "ros_csrf_token";
const SESSION_NOTICE_KEY = "ros_session_notice";

/** Single-flight refresh lock so concurrent 401 requests share ONE refresh call */
let inflightRefresh: Promise<string | null> | null = null;

export function getSessionToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setSessionToken(
  token: string,
  outletId?: string,
  csrfToken?: string,
): void {
  if (typeof window === "undefined") return;
  window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
  if (outletId) {
    window.sessionStorage.setItem(OUTLET_STORAGE_KEY, outletId);
  }
  if (csrfToken) {
    window.sessionStorage.setItem(CSRF_STORAGE_KEY, csrfToken);
  }
  window.sessionStorage.removeItem(SESSION_NOTICE_KEY);
}

export function getActiveOutletId(): string {
  if (typeof window === "undefined") return "";
  return window.sessionStorage.getItem(OUTLET_STORAGE_KEY) ?? "";
}

export function consumeSessionNotice(): string | null {
  if (typeof window === "undefined") return null;
  const msg = window.sessionStorage.getItem(SESSION_NOTICE_KEY);
  if (msg) window.sessionStorage.removeItem(SESSION_NOTICE_KEY);
  return msg;
}

export function clearSession(notice?: string): void {
  if (typeof window === "undefined") return;
  window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  window.sessionStorage.removeItem(OUTLET_STORAGE_KEY);
  window.sessionStorage.removeItem(CSRF_STORAGE_KEY);
  if (notice) {
    window.sessionStorage.setItem(SESSION_NOTICE_KEY, notice);
  }
}

export function readCookie(name: string): string | undefined {
  if (typeof document === "undefined") return undefined;
  const match = document.cookie
    .split("; ")
    .find((row) => row.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.split("=")[1]) : undefined;
}

function getCsrfToken(): string | undefined {
  return (
    readCookie("ros_csrf") ??
    (typeof window !== "undefined"
      ? window.sessionStorage.getItem(CSRF_STORAGE_KEY) ?? undefined
      : undefined)
  );
}

/**
 * Refreshes the expired access token via the HttpOnly `ros_refresh` cookie + CSRF header.
 * Uses a single-flight lock to handle concurrent API requests cleanly and prevent refresh storms.
 */
export async function refreshAccessToken(): Promise<string | null> {
  if (inflightRefresh) {
    return inflightRefresh;
  }

  inflightRefresh = (async () => {
    try {
      const csrf = getCsrfToken();
      const res = await fetch(`${API_BASE}/api/v1/auth/refresh`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(csrf ? { "X-CSRF-Token": csrf } : {}),
        },
      });
      if (!res.ok) {
        return null;
      }
      const json = (await res.json().catch(() => ({}))) as {
        data?: {
          accessToken?: string;
          csrfToken?: string;
          user?: { allowedOutletIds?: string[] };
        };
      };
      const newToken = json?.data?.accessToken;
      if (!newToken) return null;
      setSessionToken(
        newToken,
        json.data?.user?.allowedOutletIds?.[0],
        json.data?.csrfToken,
      );
      return newToken;
    } catch {
      return null;
    } finally {
      inflightRefresh = null;
    }
  })();

  return inflightRefresh;
}

/**
 * Invalidates the server-side refresh token family, clears browser session state, and redirects to login.
 */
export async function logoutSession(notice?: string): Promise<void> {
  try {
    const token = getSessionToken();
    const csrf = getCsrfToken();
    await fetch(`${API_BASE}/api/v1/auth/logout`, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(csrf ? { "X-CSRF-Token": csrf } : {}),
      },
    });
  } catch {
    // Always clear client session even if network is unavailable
  } finally {
    clearSession(notice);
    if (typeof window !== "undefined" && window.location.pathname !== "/") {
      window.location.href = "/";
    }
  }
}

export async function ensureActiveOutletId(): Promise<string> {
  const existing = getActiveOutletId();
  if (existing) return existing;
  try {
    const outlets = await apiRequest<Array<{ id: string }>>("/api/v1/outlets");
    const firstId = outlets[0]?.id ?? "";
    if (firstId && typeof window !== "undefined") {
      window.sessionStorage.setItem(OUTLET_STORAGE_KEY, firstId);
    }
    return firstId;
  } catch {
    return "";
  }
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    locale?: SupportedLocale;
    outletId?: string;
    _retried?: boolean;
  } = {},
): Promise<T> {
  const token = getSessionToken();
  const csrf = getCsrfToken();
  const outletId = options.outletId ?? getActiveOutletId();

  const res = await fetch(`${API_BASE}${path}`, {
    method: options.method ?? "GET",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(csrf ? { "X-CSRF-Token": csrf } : {}),
      ...(outletId ? { "X-Outlet-Id": outletId } : {}),
      ...(options.locale ? { "Accept-Language": options.locale } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });

  // Automatic silent refresh on 401 Unauthorized (never loops, never refreshes auth endpoints)
  const isAuthEndpoint =
    path.startsWith("/api/v1/auth/login") ||
    path.startsWith("/api/v1/auth/refresh") ||
    path.startsWith("/api/v1/auth/register");

  if (res.status === 401 && !options._retried && !isAuthEndpoint) {
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      return apiRequest<T>(path, { ...options, _retried: true });
    }
    clearSession("Your session has expired. Please sign in again.");
    if (typeof window !== "undefined" && window.location.pathname !== "/") {
      window.location.href = "/";
    }
    throw new Error("Your session has expired. Please sign in again.");
  }

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      json?.error?.message ?? json?.message ?? `Request failed (${res.status})`,
    );
  }
  return json.data as T;
}
