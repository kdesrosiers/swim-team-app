import { useEffect, useRef } from "react";

/**
 * Keep the screen on while `active` is true (Screen Wake Lock API).
 * The browser drops the lock whenever the tab is hidden, so we ask again on
 * visibilitychange. Unsupported browsers just do nothing.
 */
export function useWakeLock(active) {
  // useRef holds the lock sentinel across renders without causing re-renders.
  const sentinelRef = useRef(null);

  useEffect(() => {
    if (!active || typeof navigator === "undefined" || !("wakeLock" in navigator)) return undefined;
    let cancelled = false;

    async function acquire() {
      if (document.visibilityState !== "visible" || sentinelRef.current) return;
      try {
        const lock = await navigator.wakeLock.request("screen");
        if (cancelled) {
          lock.release().catch(() => {});
          return;
        }
        sentinelRef.current = lock;
        lock.addEventListener("release", () => {
          if (sentinelRef.current === lock) sentinelRef.current = null;
        });
      } catch {
        // Denied (battery saver, not a secure context, …): fail silently.
      }
    }

    acquire();
    document.addEventListener("visibilitychange", acquire);

    // Cleanup runs when `active` turns false or the page unmounts.
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", acquire);
      const lock = sentinelRef.current;
      sentinelRef.current = null;
      if (lock) lock.release().catch(() => {});
    };
  }, [active]);
}
