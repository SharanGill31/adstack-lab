import type { AdEnv, LazyConfig } from "../core/types";

/** "fetch" starts the slot's auction, "render" asks the ad server for its ad. */
export type LazyPhase = "fetch" | "render";

export interface LazyLoader {
  /** Report each phase once, as the slot's container comes within that phase's margin. */
  observe(divId: string, lazy: LazyConfig): void;
  unobserve(divId: string): void;
  /** Stop watching everything. */
  disconnect(): void;
}

interface Watched {
  element: Element;
  lazy: LazyConfig;
  fetched: boolean;
}

/**
 * Watches lazy slots with one shared IntersectionObserver per distinct margin.
 * Margins are a percentage of the viewport height, which is how rootMargin
 * reads a vertical percentage, so they keep up with resizes by themselves.
 */
export function createLazyLoader(
  env: Pick<AdEnv, "createObserver" | "getElement">,
  onPhase: (divId: string, phase: LazyPhase) => void,
): LazyLoader {
  const observers = new Map<number, IntersectionObserver>();
  const watched = new Map<string, Watched>();

  function observerFor(marginPct: number): IntersectionObserver {
    let observer = observers.get(marginPct);
    if (!observer) {
      observer = env.createObserver((entries) => onEntries(marginPct, entries), { rootMargin: `${marginPct}% 0px` });
      observers.set(marginPct, observer);
    }
    return observer;
  }

  function onEntries(marginPct: number, entries: IntersectionObserverEntry[]): void {
    for (const { target, isIntersecting } of entries) {
      const slot = watched.get(target.id);
      if (!isIntersecting || slot?.element !== target) continue;
      const { fetchMarginPct, renderMarginPct } = slot.lazy;

      // The render margin lies inside the fetch margin, so reaching it implies a
      // fetch, whichever observer happens to report first.
      if (!slot.fetched) {
        slot.fetched = true;
        if (fetchMarginPct !== renderMarginPct) observers.get(fetchMarginPct)?.unobserve(target);
        onPhase(target.id, "fetch");
      }
      if (marginPct === renderMarginPct && watched.has(target.id)) {
        unobserve(target.id);
        onPhase(target.id, "render");
      }
    }
  }

  function unobserve(divId: string): void {
    const slot = watched.get(divId);
    if (!slot) return;
    watched.delete(divId);
    observers.get(slot.lazy.fetchMarginPct)?.unobserve(slot.element);
    observers.get(slot.lazy.renderMarginPct)?.unobserve(slot.element);
  }

  return {
    observe(divId, lazy) {
      if (watched.has(divId)) return;
      const element = env.getElement(divId);
      if (!element) {
        // Nothing to measure: loading early beats never loading.
        onPhase(divId, "fetch");
        onPhase(divId, "render");
        return;
      }
      watched.set(divId, { element, lazy, fetched: false });
      observerFor(lazy.renderMarginPct).observe(element);
      if (lazy.fetchMarginPct !== lazy.renderMarginPct) observerFor(lazy.fetchMarginPct).observe(element);
    },
    unobserve,
    disconnect() {
      watched.clear();
      for (const observer of observers.values()) observer.disconnect();
      observers.clear();
    },
  };
}
