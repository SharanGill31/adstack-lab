/**
 * Test doubles for the vendor interfaces. Vitest only: never import from app code.
 */
import type {
  ConsentProvider,
  ConsentState,
  ConsentStatus,
  Unsubscribe,
  AdEnv,
  AdServer,
  AdServerEventType,
  AuctionResult,
  AuctionSlot,
  HeaderBidder,
  KeyValues,
  RenderInfo,
  ResolvedSlot,
  SiteConfig,
} from "../core/types";

export class FakeConsent implements ConsentProvider {
  readonly calls: string[] = [];
  private state: ConsentState;
  private readonly listeners = new Set<(s: ConsentState) => void>();

  /** `initial` is what init() resolves to, e.g. a stored decision. */
  constructor(private readonly initial: ConsentStatus = "pending") {
    this.state = { status: "pending", gdprApplies: true };
  }

  async init(): Promise<ConsentState> {
    this.calls.push("init");
    if (this.initial !== "pending") this.set(this.initial);
    return this.state;
  }

  getState(): ConsentState {
    return this.state;
  }

  whenDecided(): Promise<ConsentState> {
    if (this.state.status !== "pending") return Promise.resolve(this.state);
    return new Promise((resolve) => {
      const off = this.onChange((s) => {
        if (s.status !== "pending") {
          off();
          resolve(s);
        }
      });
    });
  }

  async acceptAll(): Promise<ConsentState> {
    this.calls.push("acceptAll");
    this.set("accepted");
    return this.state;
  }

  async rejectAll(): Promise<ConsentState> {
    this.calls.push("rejectAll");
    this.set("rejected");
    return this.state;
  }

  reset(): void {
    this.calls.push("reset");
    this.set("pending");
  }

  onChange(cb: (s: ConsentState) => void): Unsubscribe {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** Test helper: change state as the real CMP would. */
  set(status: ConsentStatus): void {
    this.state = {
      status,
      gdprApplies: true,
      tcString: status === "pending" ? undefined : `fake-tc-${status}`,
    };
    for (const cb of [...this.listeners]) cb(this.state);
  }
}

// ── Ad server and header bidder ─────────────────────────────────────────────



/** One entry per vendor call, shared by the fakes so tests can assert ordering across vendors. */
export type CallLog = string[];

export class FakeAdServer implements AdServer {
  readonly name = "fake-gpt";
  readonly defined = new Map<string, ResolvedSlot>();
  readonly slotTargeting = new Map<string, KeyValues>();
  pageTargeting: KeyValues = {};
  loadOptions: { consent: ConsentState; limitedAds: boolean } | undefined;
  /** Make load() fail. */
  failLoad = false;
  private readonly listeners = new Set<(e: { type: AdServerEventType; info: RenderInfo }) => void>();

  constructor(readonly log: CallLog = []) {}

  async load(opts: { consent: ConsentState; limitedAds: boolean }): Promise<void> {
    this.log.push(`server.load limitedAds=${opts.limitedAds}`);
    this.loadOptions = opts;
    if (this.failLoad) throw new Error("gpt.js blocked");
  }
  setPageTargeting(kv: KeyValues): void {
    this.log.push("server.setPageTargeting");
    this.pageTargeting = { ...kv };
  }
  defineSlot(slot: ResolvedSlot): void {
    this.log.push(`server.defineSlot ${slot.divId}`);
    this.defined.set(slot.divId, slot);
    this.slotTargeting.set(slot.divId, { ...slot.targeting });
  }
  setSlotTargeting(divId: string, kv: KeyValues, opts?: { clearPrefix?: string }): void {
    this.log.push(`server.setSlotTargeting ${divId} ${JSON.stringify(kv)}`);
    const current = { ...(this.slotTargeting.get(divId) ?? {}) };
    if (opts?.clearPrefix) for (const key of Object.keys(current)) if (key.startsWith(opts.clearPrefix)) delete current[key];
    this.slotTargeting.set(divId, { ...current, ...kv });
  }
  display(divId: string): void {
    this.log.push(`server.display ${divId}`);
  }
  refresh(divIds: string[]): void {
    this.log.push(`server.refresh ${divIds.join(",")}`);
  }
  destroySlots(divIds: string[]): void {
    this.log.push(`server.destroySlots ${divIds.join(",")}`);
    for (const id of divIds) this.defined.delete(id);
  }
  onEvent(cb: (e: { type: AdServerEventType; info: RenderInfo }) => void): Unsubscribe {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
  /** Test helper: simulate a GPT event. */
  emit(type: AdServerEventType, info: RenderInfo): void {
    for (const cb of [...this.listeners]) cb({ type, info });
  }
  get listenerCount(): number {
    return this.listeners.size;
  }
}

interface PendingAuction {
  slots: AuctionSlot[];
  resolve: (result: AuctionResult) => void;
}

export class FakeHeaderBidder implements HeaderBidder {
  readonly name = "fake-prebid";
  readonly auctions: AuctionSlot[][] = [];
  readonly removed: string[] = [];
  loadOptions: { consent: ConsentState; site: SiteConfig; mockBids: boolean } | undefined;
  /** Hold auctions until resolveAuction() is called. */
  manual = false;
  failLoad = false;
  throwOnRequest = false;
  private readonly pending: PendingAuction[] = [];
  private auctionCount = 0;

  constructor(readonly log: CallLog = []) {}

  async load(opts: { consent: ConsentState; site: SiteConfig; mockBids: boolean }): Promise<void> {
    this.log.push(`bidder.load mockBids=${opts.mockBids}`);
    this.loadOptions = opts;
    if (this.failLoad) throw new Error("prebid chunk failed");
  }

  requestBids(slots: AuctionSlot[], opts: { timeoutMs: number }): Promise<AuctionResult> {
    this.log.push(`bidder.requestBids ${slots.map((s) => s.divId).join(",")} timeout=${opts.timeoutMs}`);
    this.auctions.push(slots);
    if (this.throwOnRequest) return Promise.reject(new Error("adapter bug"));
    return new Promise((resolve) => {
      const auction = { slots, resolve };
      if (this.manual) this.pending.push(auction);
      else resolve(this.result(slots));
    });
  }

  removeSlots(divIds: string[]): void {
    this.log.push(`bidder.removeSlots ${divIds.join(",")}`);
    this.removed.push(...divIds);
  }

  /** Test helper: finish the oldest held auction with a winning bid per slot. */
  resolveAuction(): void {
    const auction = this.pending.shift();
    if (!auction) throw new Error("no pending auction");
    auction.resolve(this.result(auction.slots));
  }

  get pendingCount(): number {
    return this.pending.length;
  }

  /** Every slot gets a $1.50 AppNexus-style bid. */
  result(slots: AuctionSlot[]): AuctionResult {
    const n = ++this.auctionCount;
    return {
      auctionId: `auction-${n}`,
      durationMs: 120,
      timedOut: false,
      bySlot: Object.fromEntries(
        slots.map((s) => {
          const bid = { bidder: "appnexus", cpm: 1.5, currency: "USD", size: s.sizes[0], status: "bid" as const, mocked: true };
          return [s.divId, { bids: [bid], winner: bid, targeting: { hb_pb: "1.50", hb_bidder: "appnexus", hb_adid: `ad-${n}-${s.divId}` } }];
        }),
      ),
    };
  }
}

// ── Environment ─────────────────────────────────────────────────────────────

/** IntersectionObserver double: FakeEnv.scrollTo() and setInView() decide what intersects. */
export class FakeObserver {
  readonly targets = new Set<Element>();
  readonly rootMargin: string;
  /** Set for viewability observers, which setInView() drives; undefined for margin observers. */
  readonly threshold: number | undefined;

  constructor(
    private readonly callback: IntersectionObserverCallback,
    options: IntersectionObserverInit,
  ) {
    this.rootMargin = options.rootMargin ?? "0px";
    this.threshold = options.threshold as number | undefined;
  }
  observe(target: Element): void {
    this.targets.add(target);
  }
  unobserve(target: Element): void {
    this.targets.delete(target);
  }
  disconnect(): void {
    this.targets.clear();
  }
  /** Report a target that is `distancePct` of the viewport height away. */
  report(target: Element, distancePct: number): void {
    if (this.threshold === undefined) this.send({ target, isIntersecting: distancePct <= parseFloat(this.rootMargin) });
  }
  /** Report how much of a target is in the viewport, 0–1. */
  reportRatio(target: Element, intersectionRatio: number): void {
    if (this.threshold !== undefined) this.send({ target, isIntersecting: intersectionRatio > 0, intersectionRatio });
  }
  private send(entry: Partial<IntersectionObserverEntry> & { target: Element }): void {
    if (!this.targets.has(entry.target)) return;
    this.callback([entry as IntersectionObserverEntry], this as unknown as IntersectionObserver);
  }
}

export class FakeEnv implements AdEnv {
  viewportWidth = 1280;
  visible = true;
  readonly observers: FakeObserver[] = [];
  /** Ids getElement() should not find. */
  readonly missingElements = new Set<string>();
  private readonly elements = new Map<string, Element>();
  private time = 0;
  private timers: Array<{ id: number; at: number; cb: () => void }> = [];
  private nextId = 1;
  private readonly visibilityListeners = new Set<() => void>();

  now(): number {
    return this.time;
  }
  setTimeout(cb: () => void, ms: number): unknown {
    const id = this.nextId++;
    this.timers.push({ id, at: this.time + ms, cb });
    return id;
  }
  clearTimeout(handle: unknown): void {
    this.timers = this.timers.filter((t) => t.id !== handle);
  }
  /** Advance the clock, running due timers in order. */
  advance(ms: number): void {
    const target = this.time + ms;
    for (;;) {
      const next = this.timers.filter((t) => t.at <= target).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!next) break;
      this.timers = this.timers.filter((t) => t !== next);
      this.time = next.at;
      next.cb();
    }
    this.time = target;
  }
  createObserver(cb: IntersectionObserverCallback, opts: IntersectionObserverInit): IntersectionObserver {
    const observer = new FakeObserver(cb, opts);
    this.observers.push(observer);
    return observer as unknown as IntersectionObserver;
  }
  getElement(id: string): Element | null {
    if (this.missingElements.has(id)) return null;
    let element = this.elements.get(id);
    if (!element) this.elements.set(id, (element = { id } as Element));
    return element;
  }
  /** Test helper: scroll so the slot is `distancePct` of the viewport height away (0 = in view). */
  scrollTo(divId: string, distancePct: number): void {
    const element = this.getElement(divId);
    if (element) for (const observer of [...this.observers]) observer.report(element, distancePct);
  }
  /** Test helper: scroll so this share of the slot (0–1) is in the viewport. */
  setInView(divId: string, ratio: number): void {
    const element = this.getElement(divId);
    if (element) for (const observer of [...this.observers]) observer.reportRatio(element, ratio);
  }
  getViewportWidth(): number {
    return this.viewportWidth;
  }
  isPageVisible(): boolean {
    return this.visible;
  }
  onVisibilityChange(cb: () => void): Unsubscribe {
    this.visibilityListeners.add(cb);
    return () => this.visibilityListeners.delete(cb);
  }
  get visibilityListenerCount(): number {
    return this.visibilityListeners.size;
  }
  /** Test helper: simulate the tab being hidden or shown. */
  setVisible(visible: boolean): void {
    this.visible = visible;
    for (const cb of [...this.visibilityListeners]) cb();
  }
}
