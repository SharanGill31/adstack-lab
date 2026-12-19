import type { AdEnv, RefreshConfig, Unsubscribe } from "../core/types";

export interface RefreshState {
  /** Refreshes already fired. */
  refreshCount: number;
  /** When the current ad rendered. */
  lastRenderAt: number;
  /** Start of the current uninterrupted stretch in view, or null when out of view. */
  inViewSince: number | null;
  pageVisible: boolean;
  /** An auction or ad request for this slot has not finished yet. */
  inFlight: boolean;
}

export type RefreshBlock =
  | "not-refreshable"
  | "max-refreshes"
  | "in-flight"
  | "tab-hidden"
  | "min-interval"
  | "not-in-view"
  | "view-duration";

export type RefreshDecision = { ok: true } | { ok: false; reason: RefreshBlock };

/** Every rule a viewable refresh must pass. See docs/ARCHITECTURE.md § 8. */
export function canRefresh(state: RefreshState, config: false | RefreshConfig, now: number): RefreshDecision {
  const block = (reason: RefreshBlock): RefreshDecision => ({ ok: false, reason });
  if (!config) return block("not-refreshable");
  if (state.refreshCount >= config.maxRefreshes) return block("max-refreshes");
  if (state.inFlight) return block("in-flight");
  if (!state.pageVisible) return block("tab-hidden");
  if (now - state.lastRenderAt < config.minIntervalMs) return block("min-interval");
  if (state.inViewSince === null) return block("not-in-view");
  if (now - state.inViewSince < config.viewDurationMs) return block("view-duration");
  return { ok: true };
}

export interface RefreshTracker {
  /** The slot's ad rendered (or came back empty): its interval starts again. */
  rendered(divId: string, config: RefreshConfig): void;
  untrack(divId: string): void;
  /** Stop tracking everything. */
  disconnect(): void;
}

export interface RefreshHandlers {
  /** Time to run a new auction and ad request; `count` is 1 for the first refresh. */
  onRefresh(divId: string, count: number): void;
  /** The slot was due, but a rule blocked it. It is re-checked when that changes. */
  onSkip(divId: string, reason: RefreshBlock): void;
}

interface Tracked {
  element: Element;
  config: RefreshConfig;
  state: Omit<RefreshState, "pageVisible">;
  /** At least viewThreshold of the slot is in the viewport, whether or not the tab is visible. */
  inViewport: boolean;
  timer: unknown;
}

/**
 * Decides when rendered slots may refresh: one pending timer per slot, set for
 * the earliest moment the time rules can pass and re-planned whenever the slot
 * or the tab changes visibility.
 */
export function createRefreshTracker(
  env: Pick<AdEnv, "now" | "setTimeout" | "clearTimeout" | "createObserver" | "getElement" | "isPageVisible" | "onVisibilityChange">,
  { onRefresh, onSkip }: RefreshHandlers,
): RefreshTracker {
  const slots = new Map<string, Tracked>();
  /** One shared observer per distinct threshold. */
  const observers = new Map<number, IntersectionObserver>();
  let offVisibility: Unsubscribe | undefined;

  function observerFor(threshold: number): IntersectionObserver {
    let observer = observers.get(threshold);
    if (!observer) {
      observer = env.createObserver((entries) => onEntries(threshold, entries), { threshold });
      observers.set(threshold, observer);
    }
    return observer;
  }

  function onEntries(threshold: number, entries: IntersectionObserverEntry[]): void {
    for (const { target, isIntersecting, intersectionRatio } of entries) {
      const slot = slots.get(target.id);
      if (slot?.element !== target) continue;
      const inViewport = isIntersecting && intersectionRatio >= threshold;
      if (inViewport === slot.inViewport) continue;
      slot.inViewport = inViewport;
      slot.state.inViewSince = inViewport && env.isPageVisible() ? env.now() : null;
      plan(target.id, slot);
    }
  }

  function onVisibilityChange(): void {
    const visible = env.isPageVisible();
    for (const [divId, slot] of slots) {
      slot.state.inViewSince = visible && slot.inViewport ? env.now() : null;
      if (visible) plan(divId, slot);
      else if (cancel(slot)) onSkip(divId, "tab-hidden");
    }
  }

  /** Returns whether a timer was pending. */
  function cancel(slot: Tracked): boolean {
    const pending = slot.timer !== undefined;
    if (pending) env.clearTimeout(slot.timer);
    slot.timer = undefined;
    return pending;
  }

  function plan(divId: string, slot: Tracked): void {
    cancel(slot);
    const { state, config } = slot;
    if (state.inFlight || state.refreshCount >= config.maxRefreshes || !env.isPageVisible()) return;
    const now = env.now();
    const due = state.lastRenderAt + config.minIntervalMs;
    // Out of view after the interval: nothing to wait for until the slot comes back.
    if (state.inViewSince === null && due <= now) return;
    const at = state.inViewSince === null ? due : Math.max(due, state.inViewSince + config.viewDurationMs);
    slot.timer = env.setTimeout(() => check(divId, slot), Math.max(0, at - now));
  }

  function check(divId: string, slot: Tracked): void {
    slot.timer = undefined;
    const { state, config } = slot;
    const decision = canRefresh({ ...state, pageVisible: env.isPageVisible() }, config, env.now());
    if (!decision.ok) {
      onSkip(divId, decision.reason);
      // Timers can fire a hair early; the time rules just need another look.
      if (decision.reason === "min-interval" || decision.reason === "view-duration") plan(divId, slot);
      return;
    }
    state.inFlight = true;
    state.refreshCount += 1;
    onRefresh(divId, state.refreshCount);
  }

  function untrack(divId: string): void {
    const slot = slots.get(divId);
    if (!slot) return;
    cancel(slot);
    slots.delete(divId);
    observers.get(slot.config.viewThreshold)?.unobserve(slot.element);
  }

  return {
    rendered(divId, config) {
      let slot = slots.get(divId);
      if (!slot) {
        const element = env.getElement(divId);
        if (!element) return; // viewability cannot be measured, so never refresh
        const state = { refreshCount: 0, lastRenderAt: env.now(), inViewSince: null, inFlight: false };
        slot = { element, config, state, inViewport: false, timer: undefined };
        slots.set(divId, slot);
        offVisibility ??= env.onVisibilityChange(onVisibilityChange);
        observerFor(config.viewThreshold).observe(element);
      }
      slot.state.lastRenderAt = env.now();
      slot.state.inFlight = false;
      if (slot.state.refreshCount >= config.maxRefreshes) {
        onSkip(divId, "max-refreshes");
        cancel(slot);
        observers.get(config.viewThreshold)?.unobserve(slot.element);
        return;
      }
      plan(divId, slot);
    },
    untrack,
    disconnect() {
      for (const slot of slots.values()) cancel(slot);
      slots.clear();
      for (const observer of observers.values()) observer.disconnect();
      observers.clear();
      offVisibility?.();
      offVisibility = undefined;
    },
  };
}
