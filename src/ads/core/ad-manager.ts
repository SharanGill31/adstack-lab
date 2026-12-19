import { buildSizeMapping, resolveBreakpoint, sizesFor } from "../features/breakpoints";
import { createBatcher, type Batcher } from "../features/batching";
import { createLazyLoader, type LazyLoader, type LazyPhase } from "../features/lazy-load";
import { createRefreshTracker, type RefreshTracker } from "../features/refresh";
import { buildPageTargeting, buildSlotTargeting } from "../features/targeting";
import type { EventBus } from "./events";
import type {
  AdEnv,
  AdServer,
  AuctionResult,
  AuctionSlot,
  BreakpointConfig,
  ConsentProvider,
  ConsentState,
  HeaderBidder,
  PageContext,
  ResolvedSlot,
  SiteConfig,
  SlotConfig,
  Unsubscribe,
} from "./types";

export interface AdManagerDeps {
  site: SiteConfig;
  page: PageContext;
  consent: ConsentProvider;
  adServer: AdServer;
  /** null for gpt-only sites. The manager never reads site.mode. */
  headerBidder: HeaderBidder | null;
  bus: EventBus;
  env: AdEnv;
  breakpoints: BreakpointConfig[];
  slotCatalog: SlotConfig[];
  flags?: { mockBids?: boolean };
  pageViewId?: string;
  /** How batches are scheduled. Default: queueMicrotask (same tick as the registering render). */
  schedule?: (fn: () => void) => void;
}

interface SlotState {
  resolved: ResolvedSlot;
  /** The slot's auction (or lack of one) has finished and its targeting is set. */
  auctionDone: boolean;
  /** The slot should be requested from the ad server once its auction is done. */
  renderWanted: boolean;
  requested: boolean;
  /** 0 for the first ad. */
  refreshCount: number;
}

/** Bidder settings come from config; the manager does not branch on mode. */
const DEFAULT_TIMEOUT_MS = 1_000;

let pageViews = 0;

/**
 * Orchestrates one page view: waits for consent, loads vendors, sets page
 * targeting, defines slots, runs header-bidding auctions and requests ads.
 * Framework-agnostic: React calls registerSlot/unregisterSlot/destroy.
 */
export class AdManager {
  readonly pageViewId: string;
  private readonly slots = new Map<string, SlotState>();
  /** Registrations that arrived before vendors were ready, in order. */
  private readonly queued = new Map<string, string>();
  private readonly fetchBatch: Batcher<string>;
  private readonly renderBatch: Batcher<string>;
  private readonly lazyLoader: LazyLoader;
  private readonly refreshTracker: RefreshTracker;
  private headerBidder: HeaderBidder | null;
  private ready = false;
  private started = false;
  private destroyed = false;
  private pageStarted = false;
  private offServerEvents: Unsubscribe | undefined;

  constructor(private readonly deps: AdManagerDeps) {
    this.pageViewId = deps.pageViewId ?? `pv-${++pageViews}`;
    this.headerBidder = deps.headerBidder;
    const schedule = deps.schedule ?? queueMicrotask;
    this.fetchBatch = createBatcher(schedule, (ids) => void this.runAuction(ids));
    this.renderBatch = createBatcher(schedule, (ids) => this.requestAds(ids));
    this.lazyLoader = createLazyLoader(deps.env, (divId, phase) => this.onLazyPhase(divId, phase));
    this.refreshTracker = createRefreshTracker(deps.env, {
      onRefresh: (divId, count) => this.refreshSlot(divId, count),
      onSkip: (divId, reason) => deps.bus.emit("refresh:skipped", { divId, reason }),
    });
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    const { bus, consent, adServer, site } = this.deps;

    bus.emit("stage", { stage: "awaiting-consent" });
    const decision = await consent.whenDecided();
    if (this.destroyed) return;

    bus.emit("stage", { stage: "loading-vendors" });
    if (!(await this.loadVendors(decision))) return;
    if (this.destroyed) return;

    this.offServerEvents = adServer.onEvent(({ type, info }) => {
      const slot = this.slots.get(info.divId);
      if (!slot) return; // another page view's slot
      if (type === "requested") bus.emit("slot:requested", info);
      if (type === "rendered") {
        bus.emit("slot:rendered", info);
        const { refresh } = slot.resolved.config;
        if (refresh) this.refreshTracker.rendered(info.divId, refresh);
      }
      if (type === "viewable") bus.emit("slot:viewable", info);
    });

    const targeting = buildPageTargeting(site, this.deps.page);
    adServer.setPageTargeting(targeting);
    bus.emit("targeting:set", { scope: "page", targeting });
    bus.emit("page:start", { pageViewId: this.pageViewId, page: this.deps.page, targeting });
    this.pageStarted = true;

    this.ready = true;
    bus.emit("stage", { stage: "ready" });

    const queued = [...this.queued];
    this.queued.clear();
    for (const [divId, slotId] of queued) this.define(slotId, divId);
  }

  /** Called when a slot container mounts. Safe to call before start() or consent. */
  registerSlot(slotId: string, divId: string): void {
    if (this.destroyed || this.slots.has(divId) || this.queued.has(divId)) return;
    if (!this.ready) {
      this.queued.set(divId, slotId);
      return;
    }
    this.define(slotId, divId);
  }

  /** Called when a slot container unmounts (including when its route is hidden). */
  unregisterSlot(divId: string): void {
    this.queued.delete(divId);
    if (!this.slots.has(divId)) return;
    this.slots.delete(divId);
    this.lazyLoader.unobserve(divId);
    this.refreshTracker.untrack(divId);
    this.fetchBatch.discard((id) => id === divId);
    this.renderBatch.discard((id) => id === divId);
    this.deps.adServer.destroySlots([divId]);
    this.headerBidder?.removeSlots([divId]);
    this.deps.bus.emit("slot:destroyed", { divId });
  }

  /** Ends the page view. Results that arrive later are ignored. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.queued.clear();
    this.lazyLoader.disconnect();
    this.refreshTracker.disconnect();
    this.fetchBatch.clear();
    this.renderBatch.clear();
    this.offServerEvents?.();

    const divIds = [...this.slots.keys()];
    this.slots.clear();
    if (divIds.length > 0) {
      this.deps.adServer.destroySlots(divIds);
      this.headerBidder?.removeSlots(divIds);
      for (const divId of divIds) this.deps.bus.emit("slot:destroyed", { divId });
    }
    if (this.pageStarted) this.deps.bus.emit("page:end", { pageViewId: this.pageViewId });
  }

  private async loadVendors(consent: ConsentState): Promise<boolean> {
    const { adServer, site, bus, flags } = this.deps;
    const [server, bidder] = await Promise.allSettled([
      adServer.load({ consent, limitedAds: consent.status === "rejected" }),
      this.headerBidder?.load({ consent, site, mockBids: !!flags?.mockBids }),
    ]);
    if (bidder.status === "rejected") {
      // Ads still serve without header bidding.
      bus.emit("error", { source: this.headerBidder?.name ?? "header-bidder", message: `load failed: ${String(bidder.reason)}` });
      this.headerBidder = null;
    }
    if (server.status === "rejected") {
      bus.emit("error", { source: adServer.name, message: `load failed: ${String(server.reason)}` });
      return false;
    }
    return true;
  }

  private define(slotId: string, divId: string): void {
    const { site, bus, env, breakpoints, slotCatalog, adServer } = this.deps;
    const config = slotCatalog.find((s) => s.id === slotId);
    const adUnitPath = site.adUnitPaths[slotId];
    if (!config || !site.slots.includes(slotId) || !adUnitPath) {
      bus.emit("slot:skipped", { divId, slotId, reason: `slot "${slotId}" is not configured for ${site.id}` });
      return;
    }

    const breakpoint = resolveBreakpoint(env.getViewportWidth(), breakpoints);
    const sizes = sizesFor(config, breakpoint);
    if (sizes.length === 0) {
      bus.emit("slot:skipped", { divId, slotId, reason: `no sizes at ${breakpoint}` });
      return;
    }

    const resolved: ResolvedSlot = {
      slotId,
      divId,
      adUnitPath,
      sizes,
      sizeMapping: buildSizeMapping(config, breakpoints),
      targeting: buildSlotTargeting(config),
      config,
    };
    adServer.defineSlot(resolved);
    adServer.display(divId);
    this.slots.set(divId, { resolved, auctionDone: false, renderWanted: false, requested: false, refreshCount: 0 });
    bus.emit("slot:defined", { divId, slotId, adUnitPath, sizes, breakpoint, targeting: resolved.targeting });

    if (config.lazy) {
      this.lazyLoader.observe(divId, config.lazy);
      return;
    }
    this.requestFetch(divId);
    this.requestRender(divId);
  }

  /** A lazy slot came within its fetch or render margin. */
  private onLazyPhase(divId: string, phase: LazyPhase): void {
    this.deps.bus.emit("slot:lazy", { divId, phase });
    if (phase === "fetch") this.requestFetch(divId);
    else this.requestRender(divId);
  }

  /** A viewable refresh is due: run the slot through a new auction and ad request. */
  private refreshSlot(divId: string, count: number): void {
    const slot = this.slots.get(divId);
    if (!slot) return;
    slot.refreshCount = count;
    slot.auctionDone = false;
    slot.requested = false;
    const targeting = { refresh: String(count) };
    this.deps.adServer.setSlotTargeting(divId, targeting);
    this.deps.bus.emit("targeting:set", { scope: "slot", divId, targeting });
    this.requestFetch(divId);
    this.requestRender(divId);
  }

  /** Start the slot's auction (batched with other slots in the same tick). */
  private requestFetch(divId: string): void {
    if (this.slots.has(divId)) this.fetchBatch.add(divId);
  }

  /** Ask for the slot's ad as soon as its auction is done. */
  private requestRender(divId: string): void {
    const slot = this.slots.get(divId);
    if (!slot) return;
    slot.renderWanted = true;
    if (slot.auctionDone) this.renderBatch.add(divId);
  }

  private async runAuction(divIds: string[]): Promise<void> {
    const { bus, adServer, site, flags, env, breakpoints } = this.deps;
    const bidder = this.headerBidder;
    const live = divIds.filter((id) => this.slots.has(id));
    if (live.length === 0 || this.destroyed) return;

    if (bidder) {
      // Sizes for the viewport as it is now: it may have changed since the slot was defined.
      const breakpoint = resolveBreakpoint(env.getViewportWidth(), breakpoints);
      const auctionSlots: AuctionSlot[] = live.map((divId) => {
        const { slotId, adUnitPath, sizes, config } = this.slots.get(divId)!.resolved;
        const current = sizesFor(config, breakpoint);
        return { divId, slotId, adUnitPath, sizes: current.length > 0 ? current : sizes };
      });
      const timeoutMs = site.prebid?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      bus.emit("auction:start", { bidder: bidder.name, divIds: live, timeoutMs });

      let result: AuctionResult;
      try {
        result = await bidder.requestBids(auctionSlots, { timeoutMs });
      } catch (error) {
        // The contract says requestBids never rejects; stay safe if one does.
        bus.emit("error", { source: bidder.name, message: `requestBids failed: ${String(error)}` });
        result = { auctionId: "failed", durationMs: 0, timedOut: false, bySlot: {} };
      }
      if (this.destroyed) return; // a late result for a page that has gone

      bus.emit("auction:end", { bidder: bidder.name, divIds: live, result, mocked: !!flags?.mockBids });
      for (const divId of live) {
        if (!this.slots.has(divId)) continue; // removed while the auction ran
        const targeting = result.bySlot[divId]?.targeting ?? {};
        adServer.setSlotTargeting(divId, targeting, { clearPrefix: "hb_" });
        bus.emit("targeting:set", { scope: "slot", divId, targeting });
      }
    }

    for (const divId of live) {
      const slot = this.slots.get(divId);
      if (!slot) continue;
      slot.auctionDone = true;
      if (slot.renderWanted) this.renderBatch.add(divId);
    }
  }

  private requestAds(divIds: string[]): void {
    if (this.destroyed) return;
    const ids = divIds.filter((id) => {
      const slot = this.slots.get(id);
      return slot && !slot.requested;
    });
    if (ids.length === 0) return;
    for (const id of ids) this.slots.get(id)!.requested = true;
    this.deps.adServer.refresh(ids);
    for (const divId of ids) {
      const count = this.slots.get(divId)?.refreshCount ?? 0;
      if (count > 0) this.deps.bus.emit("refresh:fired", { divId, count });
    }
  }
}
