import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  apiRequest,
  clearSession,
  getSessionToken,
  logoutSession,
  setSessionToken,
} from "./api";

describe("Web API Client: Token Refresh, Concurrent 401 Coalescing, Revoked Refresh & Logout", () => {
  const storage = new Map<string, string>();
  const mockSessionStorage = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => {
      storage.set(k, v);
    },
    removeItem: (k: string) => {
      storage.delete(k);
    },
    clear: () => storage.clear(),
  };

  beforeEach(() => {
    storage.clear();
    vi.stubGlobal("window", {
      sessionStorage: mockSessionStorage,
      location: { pathname: "/", href: "/" },
    });
    vi.stubGlobal("document", { cookie: "ros_csrf=test-csrf-token" });
    setSessionToken("expired-access-token", "outlet-1", "test-csrf-token");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("coalesces 5 concurrent 401 requests into ONE single-flight /auth/refresh call and retries all 5", async () => {
    let refreshCalls = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (url.endsWith("/api/v1/auth/refresh")) {
        refreshCalls += 1;
        await new Promise((r) => setTimeout(r, 15));
        return new Response(
          JSON.stringify({
            data: {
              accessToken: "fresh-access-token",
              csrfToken: "fresh-csrf-token",
              user: { allowedOutletIds: ["outlet-1"] },
            },
          }),
          { status: 200 },
        );
      }

      if (headers.Authorization === "Bearer expired-access-token") {
        return new Response(JSON.stringify({ message: "Token expired" }), {
          status: 401,
        });
      }

      return new Response(JSON.stringify({ data: { ok: true, path: url } }), {
        status: 200,
      });
    });

    vi.stubGlobal("fetch", fetchMock);

    const results = await Promise.all([
      apiRequest<{ ok: boolean }>("/api/v1/orders"),
      apiRequest<{ ok: boolean }>("/api/v1/products"),
      apiRequest<{ ok: boolean }>("/api/v1/shifts"),
      apiRequest<{ ok: boolean }>("/api/v1/tables"),
      apiRequest<{ ok: boolean }>("/api/v1/outlets"),
    ]);

    expect(refreshCalls).toBe(1);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(getSessionToken()).toBe("fresh-access-token");
  });

  it("clears session and prevents infinite loops when refresh token is expired or revoked", async () => {
    let refreshCalls = 0;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/api/v1/auth/refresh")) {
        refreshCalls += 1;
        return new Response(JSON.stringify({ message: "Refresh token revoked" }), {
          status: 401,
        });
      }
      return new Response(JSON.stringify({ message: "Unauthorized" }), {
        status: 401,
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(apiRequest("/api/v1/orders")).rejects.toThrow(/session has expired/i);
    expect(refreshCalls).toBe(1);
    expect(getSessionToken()).toBeNull();
  });

  it("calls /api/v1/auth/logout with CSRF header and clears local session on logout", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: { loggedOut: true } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await logoutSession("Signed out.");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/api/v1/auth/logout");
    expect((init.headers as Record<string, string>)["X-CSRF-Token"]).toBe("test-csrf-token");
    expect(getSessionToken()).toBeNull();
    clearSession();
  });
});
