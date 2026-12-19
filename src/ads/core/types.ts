/**
 * Domain types and vendor interfaces for the ad stack.
 *
 * Framework-agnostic: no React, no vendor globals. Vendors (GPT, Prebid, the
 * CMP) are reached only through AdServer, HeaderBidder and ConsentProvider.
 */

// ── Primitives ──────────────────────────────────────────────────────────────

export const BREAKPOINTS = ["mobile", "tablet", "desktop"] as const;
export type Breakpoint = (typeof BREAKPOINTS)[number];

export type Size = readonly [width: number, height: number];
export type KeyValues = Record<string, string | string[]>;
export type Unsubscribe = () => void;

export const SITE_MODES = ["prebid+gpt", "gpt-only"] as const;
export type SiteMode = (typeof SITE_MODES)[number];

// ── Config (data in src/ads/config) ─────────────────────────────────────────

export interface BreakpointConfig {
  name: Breakpoint;
  /** Inclusive lower bound in CSS px. The first breakpoint starts at 0. */
  minWidth: number;
}

export interface LazyConfig {
  /** Start the auction when the slot is this % of the viewport height away. */
  fetchMarginPct: number;
  /** Request the ad server when the slot is this % away. Must be <= fetchMarginPct. */
  renderMarginPct: number;
}

export interface RefreshConfig {
  /** At least 30 000. */
  minIntervalMs: number;
  maxRefreshes: number;
  /** Share of the slot that must be in view, 0–1. */
  viewThreshold: number;
  /** How long the slot must stay in view before it may refresh. */
  viewDurationMs: number;
}

export interface SlotConfig {
  id: string;
  /** A missing or empty breakpoint means the slot is not served there. */
  sizes: Partial<Record<Breakpoint, Size[]>>;
  lazy: false | LazyConfig;
  refresh: false | RefreshConfig;
  /** Slot-level static key-values, e.g. { pos: "top" }. */
  targeting?: KeyValues;
}

export interface BidderRef {
  /** Prebid bidder code, e.g. "appnexus". Must be in the bidder catalogue. */
  bidder: string;
  params: Record<string, string | number | boolean>;
  /** Restrict to these slot ids. Omitted = every slot on the site. */
  slots?: string[];
}

export interface PriceBucket {
  /** Upper CPM bound of this bucket (exclusive of the next). */
  max: number;
  increment: number;
  precision?: number;
}

export interface PrebidSiteConfig {
  bidders: BidderRef[];
  timeoutMs: number;
  /** Custom price granularity, ascending by max. */
  priceGranularity: PriceBucket[];
  /** Simple floor applied to every ad unit, in USD CPM. */
  floorUsd: number;
}

export interface ConsentSiteConfig {
  /** IAB CMP id (2–4095). The demo uses an unregistered placeholder. */
  cmpId: number;
  cmpVersion: number;
  gdprApplies: boolean;
  /** ISO 3166-1 alpha-2, upper case. */
  publisherCC: string;
}

export interface SiteConfig {
  id: string;
  name: string;
  mode: SiteMode;
  /** Slot ids used on this site, in page order. */
  slots: string[];
  /** GAM ad unit path per slot id. */
  adUnitPaths: Record<string, string>;
  targeting: {
    /** Sent on every page of the site. */
    static: KeyValues;
    /** Extra page key-values by section id, e.g. elections. */
    sections?: Record<string, KeyValues>;
  };
  /** Required when mode is "prebid+gpt"; ignored otherwise. */
  prebid?: PrebidSiteConfig;
  consent: ConsentSiteConfig;
}

export interface AdConfig {
  breakpoints: BreakpointConfig[];
  slots: SlotConfig[];
  sites: SiteConfig[];
}

// ── Runtime context ─────────────────────────────────────────────────────────

export interface PageContext {
  siteId: string;
  pageType: "front" | "article";
  section: string;
  tags: string[];
  slug?: string;
}

export interface ResolvedSlot {
  slotId: string;
  divId: string;
  adUnitPath: string;
  /** Sizes for the current breakpoint. */
  sizes: Size[];
  /** Viewport min-width → sizes, for the ad server's size mapping. */
  sizeMapping: Array<{ minWidth: number; sizes: Size[] }>;
  targeting: KeyValues;
  config: SlotConfig;
}

// ── Consent ─────────────────────────────────────────────────────────────────

export type ConsentStatus = "pending" | "accepted" | "rejected";

export interface ConsentState {
  status: ConsentStatus;
  gdprApplies: boolean;
  tcString?: string;
  vendorListVersion?: number;
}

export interface ConsentProvider {
  /** Install the CMP API and restore a stored decision. */
  init(): Promise<ConsentState>;
  getState(): ConsentState;
  /** Resolves once status is no longer "pending". */
  whenDecided(): Promise<ConsentState>;
  acceptAll(): Promise<ConsentState>;
  rejectAll(): Promise<ConsentState>;
  /** Forget the decision (demo control). */
  reset(): void;
  onChange(cb: (state: ConsentState) => void): Unsubscribe;
}

// ── Header bidding ──────────────────────────────────────────────────────────

export type BidStatus = "bid" | "no-bid" | "timeout" | "rejected-floor" | "blocked-consent";

export interface BidInfo {
  bidder: string;
  cpm: number;
  currency: string;
  size?: Size;
  timeToRespondMs?: number;
  status: BidStatus;
  mocked: boolean;
}

export interface AuctionSlot {
  divId: string;
  slotId: string;
  adUnitPath: string;
  sizes: Size[];
}

export interface SlotAuctionResult {
  bids: BidInfo[];
  winner?: BidInfo;
  /** Ad server key-values, e.g. hb_pb, hb_bidder, hb_adid. */
  targeting: KeyValues;
}

export interface AuctionResult {
  auctionId: string;
  durationMs: number;
  timedOut: boolean;
  bySlot: Record<string, SlotAuctionResult>;
}

export interface HeaderBidder {
  readonly name: string;
  /** Idempotent. */
  load(opts: { consent: ConsentState; site: SiteConfig; mockBids: boolean }): Promise<void>;
  /** Never rejects; resolves within timeoutMs plus a failsafe margin. */
  requestBids(slots: AuctionSlot[], opts: { timeoutMs: number }): Promise<AuctionResult>;
  removeSlots(divIds: string[]): void;
}

// ── Ad server ───────────────────────────────────────────────────────────────

export interface RenderInfo {
  divId: string;
  isEmpty: boolean;
  size?: Size;
  lineItemId?: number | null;
  creativeId?: number | null;
}

export type AdServerEventType = "requested" | "rendered" | "viewable";

export interface AdServer {
  readonly name: string;
  /** Idempotent. Disables initial load and enables single request. */
  load(opts: { consent: ConsentState; limitedAds: boolean }): Promise<void>;
  /** Replaces all previous page-level key-values. */
  setPageTargeting(kv: KeyValues): void;
  defineSlot(slot: ResolvedSlot): void;
  /** clearPrefix removes existing keys with that prefix first (e.g. stale "hb_"). */
  setSlotTargeting(divId: string, kv: KeyValues, opts?: { clearPrefix?: string }): void;
  /** Registers the slot; nothing is requested until refresh(). */
  display(divId: string): void;
  refresh(divIds: string[]): void;
  destroySlots(divIds: string[]): void;
  onEvent(cb: (e: { type: AdServerEventType; info: RenderInfo }) => void): Unsubscribe;
}

// ── Environment (injected so core stays testable) ───────────────────────────

export interface AdEnv {
  now(): number;
  setTimeout(cb: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  createObserver(cb: IntersectionObserverCallback, opts: IntersectionObserverInit): IntersectionObserver;
  /** The element with this id, for observers. Core never reads or changes it. */
  getElement(id: string): Element | null;
  getViewportWidth(): number;
  isPageVisible(): boolean;
  onVisibilityChange(cb: () => void): Unsubscribe;
}
