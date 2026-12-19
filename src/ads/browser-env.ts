import type { AdEnv } from "./core/types";

/** The real browser behind AdEnv. Created by the runtime; core only sees the interface. */
export function createBrowserEnv(): AdEnv {
  return {
    now: () => performance.now(),
    setTimeout: (cb, ms) => window.setTimeout(cb, ms),
    clearTimeout: (handle) => window.clearTimeout(handle as number),
    createObserver: (cb, opts) => new IntersectionObserver(cb, opts),
    getElement: (id) => document.getElementById(id),
    getViewportWidth: () => window.innerWidth,
    isPageVisible: () => document.visibilityState === "visible",
    onVisibilityChange: (cb) => {
      document.addEventListener("visibilitychange", cb);
      return () => document.removeEventListener("visibilitychange", cb);
    },
  };
}
