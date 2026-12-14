import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("Phase 12: PWA Manifest & Service Worker Cold Offline Boot Contract", () => {
  const publicDir = resolve(__dirname, "../../public");

  it("ships a valid installable manifest.webmanifest pointing to /pos", () => {
    const raw = readFileSync(resolve(publicDir, "manifest.webmanifest"), "utf8");
    const manifest = JSON.parse(raw) as Record<string, unknown>;
    expect(manifest.short_name).toBe("RestaurantOS");
    expect(manifest.start_url).toBe("/pos");
    expect(manifest.display).toBe("standalone");
    expect(Array.isArray(manifest.icons)).toBe(true);
  });

  it("ships a versioned Service Worker that precaches /pos, bypasses /api/, and evicts stale caches", () => {
    const sw = readFileSync(resolve(publicDir, "sw.js"), "utf8");
    expect(sw).toContain('const SW_VERSION = "v1"');
    expect(sw).toContain('"/pos"');
    expect(sw).toContain('url.pathname.startsWith("/api/")');
    expect(sw).toContain('url.pathname.startsWith("/_next/static/")');
    expect(sw).toContain("caches.delete");
    expect(sw).toContain("SKIP_WAITING");
    expect(sw).toContain('await cache.match("/pos")');
  });
});
