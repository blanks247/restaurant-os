"use client";

import type { SupportedLocale } from "@restaurant-os/types";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

const TOKEN_STORAGE_KEY = "ros_access_token";
const OUTLET_STORAGE_KEY = "ros_active_outlet_id";
const CSRF_STORAGE_KEY = "ros_csrf_token";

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
}

export function getActiveOutletId(): string {
  if (typeof window === "undefined") return "";
  return window.sessionStorage.getItem(OUTLET_STORAGE_KEY) ?? "";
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

export function clearSession(): void {
  if (typeof window === "undefined") return;
  window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  window.sessionStorage.removeItem(OUTLET_STORAGE_KEY);
  window.sessionStorage.removeItem(CSRF_STORAGE_KEY);
}

export function readCookie(name: string): string | undefined {
  if (typeof document === "undefined") return undefined;
  const match = document.cookie
    .split("; ")
    .find((row) => row.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.split("=")[1]) : undefined;
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    locale?: SupportedLocale;
    outletId?: string;
  } = {},
): Promise<T> {
  const token = getSessionToken();
  const csrf =
    readCookie("ros_csrf") ??
    (typeof window !== "undefined"
      ? window.sessionStorage.getItem(CSRF_STORAGE_KEY) ?? undefined
      : undefined);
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

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error?.message ?? json?.message ?? `Request failed (${res.status})`);
  }
  return json.data as T;
}
