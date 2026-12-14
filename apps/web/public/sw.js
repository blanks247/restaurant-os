/* RestaurantOS Production Service Worker — Cold Offline Boot & Safe Cache Lifecycle */
const SW_VERSION = "v1";
const SHELL_CACHE = `restaurantos-shell-${SW_VERSION}`;
const ASSET_CACHE = `restaurantos-assets-${SW_VERSION}`;

const PRECACHE_ROUTES = ["/", "/pos", "/kds", "/manifest.webmanifest", "/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then(async (cache) => {
      await Promise.allSettled(
        PRECACHE_ROUTES.map(async (url) => {
          const res = await fetch(url, { cache: "reload" });
          if (res.ok) {
            await cache.put(url, res);
          }
        }),
      );
    }),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== SHELL_CACHE && k !== ASSET_CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache API calls or auth endpoints — offline POS data lives in IndexedDB/Dexie
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/ws/")) {
    return;
  }

  // Immutable Next.js static bundles: cache-first with background population
  if (url.pathname.startsWith("/_next/static/") || url.pathname.endsWith(".svg")) {
    event.respondWith(
      caches.open(ASSET_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const networkRes = await fetch(request);
          if (networkRes.ok) {
            cache.put(request, networkRes.clone());
          }
          return networkRes;
        } catch {
          return cached || Response.error();
        }
      }),
    );
    return;
  }

  // HTML navigations & RSC payloads: network-first with cold offline shell fallback
  if (
    request.mode === "navigate" ||
    request.headers.get("accept")?.includes("text/html") ||
    url.searchParams.has("_rsc")
  ) {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        try {
          const networkRes = await fetch(request);
          if (networkRes.ok) {
            cache.put(request, networkRes.clone());
            // Also cache pathname without query params for clean cold-boot match
            cache.put(url.pathname, networkRes.clone());
          }
          return networkRes;
        } catch {
          const exact = await cache.match(request);
          if (exact) return exact;
          const byPath = await cache.match(url.pathname);
          if (byPath) return byPath;
          const posShell = await cache.match("/pos");
          if (posShell) return posShell;
          const rootShell = await cache.match("/");
          return rootShell || Response.error();
        }
      }),
    );
  }
});
