"use client";

import React, { useEffect, useState } from "react";

/**
 * Registers the RestaurantOS Service Worker (/sw.js) for PWA Cold Offline Boot
 * and manages safe cache/version updates without disrupting active POS billing.
 */
export function PwaRegistrar() {
  const [updateWaiting, setUpdateWaiting] = useState<ServiceWorker | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
      return;
    }

    let mounted = true;

    const register = async () => {
      try {
        const reg = await navigator.serviceWorker.register("/sw.js", {
          scope: "/",
        });

        if (reg.waiting && mounted) {
          setUpdateWaiting(reg.waiting);
        }

        reg.addEventListener("updatefound", () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener("statechange", () => {
            if (
              installing.state === "installed" &&
              navigator.serviceWorker.controller &&
              mounted
            ) {
              setUpdateWaiting(installing);
            }
          });
        });
      } catch {
        // Non-fatal in unsupported/private browser contexts
      }
    };

    void register();

    return () => {
      mounted = false;
    };
  }, []);

  if (!updateWaiting) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 right-4 z-50 flex items-center gap-3 rounded-xl border border-orange-200 bg-white px-4 py-2.5 text-xs font-medium text-slate-800 shadow-lg"
    >
      <span>New RestaurantOS update ready.</span>
      <button
        type="button"
        onClick={() => {
          updateWaiting.postMessage({ type: "SKIP_WAITING" });
          window.location.reload();
        }}
        className="rounded-lg bg-brand px-2.5 py-1 font-semibold text-white hover:opacity-90"
      >
        Reload
      </button>
    </div>
  );
}
