# AdStack Lab: architecture

## 1. Purpose

This app proves hands-on skill with a publisher ad stack for a client that runs 80–90 news sites. Some of those sites run **Prebid.js + Google Ad Manager (GPT)**, some run **GPT only**, and some use **custom wrappers**. The demo has to show four things:

- **Consent:** a TCF v2.2 CMP gates every ad request.
- **Header bidding:** a Prebid auction runs before GAM, and its targeting reaches GPT.
- **Mode-agnostic core:** one core serves both modes, chosen by config.
- **Performance:** lazy loading, viewable refresh, zero CLS and observable Web Vitals.

The two fictional publications share one codebase:

| Site id        | Name             | Mode         | Sections |
|----------------|------------------|--------------|----------|
| `daily-ledger` | The Daily Ledger | `prebid+gpt` | news, politics, **elections**, business |
| `pitchside`    | Pitchside        | `gpt-only`   | football, cricket, tennis |

Routes: `/` lists the publications, `/[site]` is the front page and `/[site]/[slug]` is a server-rendered article.

Slots:

| Slot id           | Mobile (<768) | Tablet (768–1023) | Desktop (≥1024) | Lazy (fetch/render % viewport) | Refresh |
|-------------------|---------------|-------------------|-----------------|--------------------------------|---------|
| `top-leaderboard` | 320x50        | 728x90            | 728x90          | eager                          | no      |
| `rail-mpu`        | –             | –                 | 300x250         | eager                          | no      |
| `rail-halfpage`   | –             | –                 | 300x600         | eager                          | yes     |
| `in-article`      | 300x250       | 300x250           | 300x250         | 100 / 25                       | no      |
| `below-fold`      | 300x250       | 728x90            | 728x90          | 150 / 50                       | yes     |

The in-article slot sits after paragraph 3.

## 2. Folder tree

```
.github/workflows/ci.yml            lint, typecheck, vitest, playwright
docs/ARCHITECTURE.md
CLAUDE.md
public/gvl/vendor-list.json         pinned snapshot of the official GVL v3
scripts/update-gvl.mjs              refreshes the snapshot by hand (never at runtime)
e2e/                                consent-gating, slots-render, cls, route-change specs + helpers/network.ts
vitest.config.ts  playwright.config.ts
src/
  app/
    layout.tsx                      root html/body
    page.tsx                        /  (publication list)
    [site]/layout.tsx               site chrome + <ConsentBanner/> + <AdDebugPanel/>
    [site]/page.tsx                 front page (server)
    [site]/[slug]/page.tsx          article (server; generateStaticParams)
    globals.css                     .ad-slot reserved-height rules (breakpoint media queries)
  content/                          mock data: sites.ts, articles/ledger.ts, articles/pitchside.ts
  ads/
    core/
      types.ts                      all interfaces and domain types
      events.ts                     typed EventBus + AdEventMap
      ad-manager.ts                 orchestration for one page view
      runtime.ts                    session-level holder: consent, vendors (loaded once), bus
    features/                       pure TS, no vendor globals
      breakpoints.ts                resolve breakpoint; sizes per breakpoint; max reserved height
      targeting.ts                  build page/slot key-values; sanitize to GAM limits
      lazy-load.ts                  IntersectionObserver registry (fetch + render margins)
      refresh.ts                    viewability tracker + pure canRefresh() rules
      batching.ts                   coalesce slot requests in one tick into one auction
    config/
      breakpoints.ts  slots.ts  bidders.ts  sites.ts  prebid.ts
      validate.ts                   hand-written validation (run at module load + in tests)
      index.ts                      getSiteConfig(siteId): resolved + validated
    consent/iab-tcf/
      iab-tcf-consent.ts            ConsentProvider: CmpApi (__tcfapi) + TCModel/TCString
      storage.ts                    euconsent-v2 cookie + localStorage
    providers/
      gpt/gpt-ad-server.ts          AdServer impl
      prebid/prebid-header-bidder.ts HeaderBidder impl (dynamic import of prebid + modules)
      prebid/mock-bids.ts           debugging-module intercept rules (?adsmock=1)
    testing/fakes.ts                FakeConsent, FakeAdServer, FakeHeaderBidder, FakeEnv
    react/
      AdProvider.tsx  AdSlot.tsx  ConsentBanner.tsx  AdDebugPanel.tsx  useWebVitals.ts
```

Dependencies only point inwards. `react` → `core`/`features`/`config`. `providers` and `consent` → `core/types`. `core` → `features` + `config`. Nothing in `core`, `features` or `config` imports React, a provider or a vendor package.

## 3. Interfaces (`src/ads/core/types.ts`)

```ts
type Breakpoint = 'mobile' | 'tablet' | 'desktop';
type Size = readonly [width: number, height: number];
type KeyValues = Record<string, string | string[]>;
type Unsubscribe = () => void;
type SiteMode = 'prebid+gpt' | 'gpt-only';

interface SlotConfig {
  id: string;
  sizes: Partial<Record<Breakpoint, Size[]>>;   // missing or [] = not served at this breakpoint
  lazy: false | { fetchMarginPct: number; renderMarginPct: number };   // fetch >= render >= 0
  refresh: false | { minIntervalMs: number; maxRefreshes: number; viewThreshold: number; viewDurationMs: number };
  targeting?: KeyValues;                        // slot-level static KVs, e.g. pos=top
}

interface SiteConfig {
  id: string; name: string; mode: SiteMode;
  adUnitPaths: Record<string /* slotId */, string>;   // under /6355419/Travel/...
  slots: string[];
  targeting: { static: KeyValues; sections?: Record<string, KeyValues> };
  prebid?: { bidders: BidderRef[]; timeoutMs: number; priceGranularity: PriceBucket[]; floorUsd: number }; // required for prebid+gpt
  consent: { cmpId: number; cmpVersion: number; gdprApplies: boolean; publisherCC: string };
}

interface PageContext { siteId: string; pageType: 'front' | 'article'; section: string; tags: string[]; slug?: string }

interface ResolvedSlot {
  slotId: string; divId: string; adUnitPath: string;
  sizes: Size[];                                // for the current breakpoint
  sizeMapping: Array<{ minWidth: number; sizes: Size[] }>;   // for GPT
  targeting: KeyValues; config: SlotConfig;
}

// ── Consent ──
type ConsentStatus = 'pending' | 'accepted' | 'rejected';
interface ConsentState { status: ConsentStatus; gdprApplies: boolean; tcString?: string; vendorListVersion?: number }

interface ConsentProvider {
  init(): Promise<ConsentState>;          // install __tcfapi, restore stored decision
  getState(): ConsentState;
  whenDecided(): Promise<ConsentState>;   // resolves once status !== 'pending'
  acceptAll(): Promise<ConsentState>;
  rejectAll(): Promise<ConsentState>;
  reset(): void;                          // demo: forget the decision
  onChange(cb: (s: ConsentState) => void): Unsubscribe;
}

// ── Header bidding ──
interface BidInfo {
  bidder: string; cpm: number; currency: string; size?: Size; timeToRespondMs?: number;
  status: 'bid' | 'no-bid' | 'timeout' | 'rejected-floor' | 'blocked-consent';
  mocked: boolean;
}
interface AuctionSlot { divId: string; slotId: string; adUnitPath: string; sizes: Size[] }
interface AuctionResult {
  auctionId: string; durationMs: number; timedOut: boolean;
  bySlot: Record<string /* divId */, { bids: BidInfo[]; winner?: BidInfo; targeting: KeyValues }>;
}

interface HeaderBidder {
  readonly name: string;
  load(opts: { consent: ConsentState; site: SiteConfig; mockBids: boolean }): Promise<void>;  // idempotent
  requestBids(slots: AuctionSlot[], opts: { timeoutMs: number }): Promise<AuctionResult>;   // never rejects; failsafe timeout
  removeSlots(divIds: string[]): void;
}

// ── Ad server ──
interface RenderInfo { divId: string; isEmpty: boolean; size?: Size; lineItemId?: number | null; creativeId?: number | null }

interface AdServer {
  readonly name: string;
  load(opts: { consent: ConsentState; limitedAds: boolean }): Promise<void>;  // idempotent
  setPageTargeting(kv: KeyValues): void;          // clears previous page keys first
  defineSlot(slot: ResolvedSlot): void;
  setSlotTargeting(divId: string, kv: KeyValues, opts?: { clearPrefix?: string }): void;
  display(divId: string): void;                   // registers only (initial load disabled)
  refresh(divIds: string[]): void;                // actually requests
  destroySlots(divIds: string[]): void;
  onEvent(cb: (e: { type: 'requested' | 'rendered' | 'viewable'; info: RenderInfo }) => void): Unsubscribe;
}

// ── Environment (injected; browser APIs only, never vendor globals) ──
interface AdEnv {
  now(): number;
  setTimeout(cb: () => void, ms: number): unknown; clearTimeout(handle: unknown): void;
  createObserver(cb: IntersectionObserverCallback, opts: IntersectionObserverInit): IntersectionObserver;
  getViewportWidth(): number;
  isPageVisible(): boolean;
  onVisibilityChange(cb: () => void): Unsubscribe;
}
```

`src/ads/core/types.ts` is the source of truth. The block above is a summary.

### Config validation

`config/validate.ts` checks every rule below. `config/index.ts` calls `assertValidAdConfig` when it is first imported, so a bad config fails the build and every test, never a live page. Every error is reported at once.

- **Breakpoints:** exactly mobile, tablet, desktop, in that order; start at 0; widths strictly increasing.
- **Slots:** kebab-case unique ids; at least one breakpoint with sizes; sizes are positive integers; lazy `fetch ≥ render ≥ 0`; refresh `minIntervalMs ≥ 30 000`, `viewDurationMs ≥ 1 000`, `0 < viewThreshold ≤ 1`, integer `maxRefreshes ≥ 1`.
- **Targeting:** keys `^[a-z][a-z0-9_]{0,19}# AdStack Lab: architecture

## 1. Purpose

This app proves hands-on skill with a publisher ad stack for a client that runs 80–90 news sites. Some of those sites run **Prebid.js + Google Ad Manager (GPT)**, some run **GPT only**, and some use **custom wrappers**. The demo has to show four things:

- **Consent:** a TCF v2.2 CMP gates every ad request.
- **Header bidding:** a Prebid auction runs before GAM, and its targeting reaches GPT.
- **Mode-agnostic core:** one core serves both modes, chosen by config.
- **Performance:** lazy loading, viewable refresh, zero CLS and observable Web Vitals.

The two fictional publications share one codebase:

| Site id        | Name             | Mode         | Sections |
|----------------|------------------|--------------|----------|
| `daily-ledger` | The Daily Ledger | `prebid+gpt` | news, politics, **elections**, business |
| `pitchside`    | Pitchside        | `gpt-only`   | football, cricket, tennis |

Routes: `/` lists the publications, `/[site]` is the front page and `/[site]/[slug]` is a server-rendered article.

Slots:

| Slot id           | Mobile (<768) | Tablet (768–1023) | Desktop (≥1024) | Lazy (fetch/render % viewport) | Refresh |
|-------------------|---------------|-------------------|-----------------|--------------------------------|---------|
| `top-leaderboard` | 320x50        | 728x90            | 728x90          | eager                          | no      |
| `rail-mpu`        | –             | –                 | 300x250         | eager                          | no      |
| `rail-halfpage`   | –             | –                 | 300x600         | eager                          | yes     |
| `in-article`      | 300x250       | 300x250           | 300x250         | 100 / 25                       | no      |
| `below-fold`      | 300x250       | 728x90            | 728x90          | 150 / 50                       | yes     |

The in-article slot sits after paragraph 3.

## 2. Folder tree

```
.github/workflows/ci.yml            lint, typecheck, vitest, playwright
docs/ARCHITECTURE.md
CLAUDE.md
public/gvl/vendor-list.json         pinned snapshot of the official GVL v3
scripts/update-gvl.mjs              refreshes the snapshot by hand (never at runtime)
e2e/                                consent-gating, slots-render, cls, route-change specs + helpers/network.ts
vitest.config.ts  playwright.config.ts
src/
  app/
    layout.tsx                      root html/body
    page.tsx                        /  (publication list)
    [site]/layout.tsx               site chrome + <ConsentBanner/> + <AdDebugPanel/>
    [site]/page.tsx                 front page (server)
    [site]/[slug]/page.tsx          article (server; generateStaticParams)
    globals.css                     .ad-slot reserved-height rules (breakpoint media queries)
  content/                          mock data: sites.ts, articles/ledger.ts, articles/pitchside.ts
  ads/
    core/
      types.ts                      all interfaces and domain types
      events.ts                     typed EventBus + AdEventMap
      ad-manager.ts                 orchestration for one page view
      runtime.ts                    session-level holder: consent, vendors (loaded once), bus
    features/                       pure TS, no vendor globals
      breakpoints.ts                resolve breakpoint; sizes per breakpoint; max reserved height
      targeting.ts                  build page/slot key-values; sanitize to GAM limits
      lazy-load.ts                  IntersectionObserver registry (fetch + render margins)
      refresh.ts                    viewability tracker + pure canRefresh() rules
      batching.ts                   coalesce slot requests in one tick into one auction
    config/
      breakpoints.ts  slots.ts  bidders.ts  sites.ts  prebid.ts
      validate.ts                   hand-written validation (run at module load + in tests)
      index.ts                      getSiteConfig(siteId): resolved + validated
    consent/iab-tcf/
      iab-tcf-consent.ts            ConsentProvider: CmpApi (__tcfapi) + TCModel/TCString
      storage.ts                    euconsent-v2 cookie + localStorage
    providers/
      gpt/gpt-ad-server.ts          AdServer impl
      prebid/prebid-header-bidder.ts HeaderBidder impl (dynamic import of prebid + modules)
      prebid/mock-bids.ts           debugging-module intercept rules (?adsmock=1)
    testing/fakes.ts                FakeConsent, FakeAdServer, FakeHeaderBidder, FakeEnv
    react/
      AdProvider.tsx  AdSlot.tsx  ConsentBanner.tsx  AdDebugPanel.tsx  useWebVitals.ts
```

Dependencies only point inwards. `react` → `core`/`features`/`config`. `providers` and `consent` → `core/types`. `core` → `features` + `config`. Nothing in `core`, `features` or `config` imports React, a provider or a vendor package.

## 3. Interfaces (`src/ads/core/types.ts`)

```ts
type Breakpoint = 'mobile' | 'tablet' | 'desktop';
type Size = readonly [width: number, height: number];
type KeyValues = Record<string, string | string[]>;
type Unsubscribe = () => void;
type SiteMode = 'prebid+gpt' | 'gpt-only';

interface SlotConfig {
  id: string;
  sizes: Partial<Record<Breakpoint, Size[]>>;   // missing or [] = not served at this breakpoint
  lazy: false | { fetchMarginPct: number; renderMarginPct: number };   // fetch >= render >= 0
  refresh: false | { minIntervalMs: number; maxRefreshes: number; viewThreshold: number; viewDurationMs: number };
  targeting?: KeyValues;                        // slot-level static KVs, e.g. pos=top
}

interface SiteConfig {
  id: string; name: string; mode: SiteMode;
  adUnitPaths: Record<string /* slotId */, string>;   // under /6355419/Travel/...
  slots: string[];
  targeting: { static: KeyValues; sections?: Record<string, KeyValues> };
  prebid?: { bidders: BidderRef[]; timeoutMs: number; priceGranularity: PriceBucket[]; floorUsd: number }; // required for prebid+gpt
  consent: { cmpId: number; cmpVersion: number; gdprApplies: boolean; publisherCC: string };
}

interface PageContext { siteId: string; pageType: 'front' | 'article'; section: string; tags: string[]; slug?: string }

interface ResolvedSlot {
  slotId: string; divId: string; adUnitPath: string;
  sizes: Size[];                                // for the current breakpoint
  sizeMapping: Array<{ minWidth: number; sizes: Size[] }>;   // for GPT
  targeting: KeyValues; config: SlotConfig;
}

// ── Consent ──
type ConsentStatus = 'pending' | 'accepted' | 'rejected';
interface ConsentState { status: ConsentStatus; gdprApplies: boolean; tcString?: string; vendorListVersion?: number }

interface ConsentProvider {
  init(): Promise<ConsentState>;          // install __tcfapi, restore stored decision
  getState(): ConsentState;
  whenDecided(): Promise<ConsentState>;   // resolves once status !== 'pending'
  acceptAll(): Promise<ConsentState>;
  rejectAll(): Promise<ConsentState>;
  reset(): void;                          // demo: forget the decision
  onChange(cb: (s: ConsentState) => void): Unsubscribe;
}

// ── Header bidding ──
interface BidInfo {
  bidder: string; cpm: number; currency: string; size?: Size; timeToRespondMs?: number;
  status: 'bid' | 'no-bid' | 'timeout' | 'rejected-floor' | 'blocked-consent';
  mocked: boolean;
}
interface AuctionSlot { divId: string; slotId: string; adUnitPath: string; sizes: Size[] }
interface AuctionResult {
  auctionId: string; durationMs: number; timedOut: boolean;
  bySlot: Record<string /* divId */, { bids: BidInfo[]; winner?: BidInfo; targeting: KeyValues }>;
}

interface HeaderBidder {
  readonly name: string;
  load(opts: { consent: ConsentState; site: SiteConfig; mockBids: boolean }): Promise<void>;  // idempotent
  requestBids(slots: AuctionSlot[], opts: { timeoutMs: number }): Promise<AuctionResult>;   // never rejects; failsafe timeout
  removeSlots(divIds: string[]): void;
}

// ── Ad server ──
interface RenderInfo { divId: string; isEmpty: boolean; size?: Size; lineItemId?: number | null; creativeId?: number | null }

interface AdServer {
  readonly name: string;
  load(opts: { consent: ConsentState; limitedAds: boolean }): Promise<void>;  // idempotent
  setPageTargeting(kv: KeyValues): void;          // clears previous page keys first
  defineSlot(slot: ResolvedSlot): void;
  setSlotTargeting(divId: string, kv: KeyValues, opts?: { clearPrefix?: string }): void;
  display(divId: string): void;                   // registers only (initial load disabled)
  refresh(divIds: string[]): void;                // actually requests
  destroySlots(divIds: string[]): void;
  onEvent(cb: (e: { type: 'requested' | 'rendered' | 'viewable'; info: RenderInfo }) => void): Unsubscribe;
}

// ── Environment (injected; browser APIs only, never vendor globals) ──
interface AdEnv {
  now(): number;
  setTimeout(cb: () => void, ms: number): unknown; clearTimeout(handle: unknown): void;
  createObserver(cb: IntersectionObserverCallback, opts: IntersectionObserverInit): IntersectionObserver;
  getViewportWidth(): number;
  isPageVisible(): boolean;
  onVisibilityChange(cb: () => void): Unsubscribe;
}
```

, values `^[a-z0-9_.+-]{1,40}# AdStack Lab: architecture

## 1. Purpose

This app proves hands-on skill with a publisher ad stack for a client that runs 80–90 news sites. Some of those sites run **Prebid.js + Google Ad Manager (GPT)**, some run **GPT only**, and some use **custom wrappers**. The demo has to show four things:

- **Consent:** a TCF v2.2 CMP gates every ad request.
- **Header bidding:** a Prebid auction runs before GAM, and its targeting reaches GPT.
- **Mode-agnostic core:** one core serves both modes, chosen by config.
- **Performance:** lazy loading, viewable refresh, zero CLS and observable Web Vitals.

The two fictional publications share one codebase:

| Site id        | Name             | Mode         | Sections |
|----------------|------------------|--------------|----------|
| `daily-ledger` | The Daily Ledger | `prebid+gpt` | news, politics, **elections**, business |
| `pitchside`    | Pitchside        | `gpt-only`   | football, cricket, tennis |

Routes: `/` lists the publications, `/[site]` is the front page and `/[site]/[slug]` is a server-rendered article.

Slots:

| Slot id           | Mobile (<768) | Tablet (768–1023) | Desktop (≥1024) | Lazy (fetch/render % viewport) | Refresh |
|-------------------|---------------|-------------------|-----------------|--------------------------------|---------|
| `top-leaderboard` | 320x50        | 728x90            | 728x90          | eager                          | no      |
| `rail-mpu`        | –             | –                 | 300x250         | eager                          | no      |
| `rail-halfpage`   | –             | –                 | 300x600         | eager                          | yes     |
| `in-article`      | 300x250       | 300x250           | 300x250         | 100 / 25                       | no      |
| `below-fold`      | 300x250       | 728x90            | 728x90          | 150 / 50                       | yes     |

The in-article slot sits after paragraph 3.

## 2. Folder tree

```
.github/workflows/ci.yml            lint, typecheck, vitest, playwright
docs/ARCHITECTURE.md
CLAUDE.md
public/gvl/vendor-list.json         pinned snapshot of the official GVL v3
scripts/update-gvl.mjs              refreshes the snapshot by hand (never at runtime)
e2e/                                consent-gating, slots-render, cls, route-change specs + helpers/network.ts
vitest.config.ts  playwright.config.ts
src/
  app/
    layout.tsx                      root html/body
    page.tsx                        /  (publication list)
    [site]/layout.tsx               site chrome + <ConsentBanner/> + <AdDebugPanel/>
    [site]/page.tsx                 front page (server)
    [site]/[slug]/page.tsx          article (server; generateStaticParams)
    globals.css                     .ad-slot reserved-height rules (breakpoint media queries)
  content/                          mock data: sites.ts, articles/ledger.ts, articles/pitchside.ts
  ads/
    core/
      types.ts                      all interfaces and domain types
      events.ts                     typed EventBus + AdEventMap
      ad-manager.ts                 orchestration for one page view
      runtime.ts                    session-level holder: consent, vendors (loaded once), bus
    features/                       pure TS, no vendor globals
      breakpoints.ts                resolve breakpoint; sizes per breakpoint; max reserved height
      targeting.ts                  build page/slot key-values; sanitize to GAM limits
      lazy-load.ts                  IntersectionObserver registry (fetch + render margins)
      refresh.ts                    viewability tracker + pure canRefresh() rules
      batching.ts                   coalesce slot requests in one tick into one auction
    config/
      breakpoints.ts  slots.ts  bidders.ts  sites.ts  prebid.ts
      validate.ts                   hand-written validation (run at module load + in tests)
      index.ts                      getSiteConfig(siteId): resolved + validated
    consent/iab-tcf/
      iab-tcf-consent.ts            ConsentProvider: CmpApi (__tcfapi) + TCModel/TCString
      storage.ts                    euconsent-v2 cookie + localStorage
    providers/
      gpt/gpt-ad-server.ts          AdServer impl
      prebid/prebid-header-bidder.ts HeaderBidder impl (dynamic import of prebid + modules)
      prebid/mock-bids.ts           debugging-module intercept rules (?adsmock=1)
    testing/fakes.ts                FakeConsent, FakeAdServer, FakeHeaderBidder, FakeEnv
    react/
      AdProvider.tsx  AdSlot.tsx  ConsentBanner.tsx  AdDebugPanel.tsx  useWebVitals.ts
```

Dependencies only point inwards. `react` → `core`/`features`/`config`. `providers` and `consent` → `core/types`. `core` → `features` + `config`. Nothing in `core`, `features` or `config` imports React, a provider or a vendor package.

## 3. Interfaces (`src/ads/core/types.ts`)

```ts
type Breakpoint = 'mobile' | 'tablet' | 'desktop';
type Size = readonly [width: number, height: number];
type KeyValues = Record<string, string | string[]>;
type Unsubscribe = () => void;
type SiteMode = 'prebid+gpt' | 'gpt-only';

interface SlotConfig {
  id: string;
  sizes: Partial<Record<Breakpoint, Size[]>>;   // missing or [] = not served at this breakpoint
  lazy: false | { fetchMarginPct: number; renderMarginPct: number };   // fetch >= render >= 0
  refresh: false | { minIntervalMs: number; maxRefreshes: number; viewThreshold: number; viewDurationMs: number };
  targeting?: KeyValues;                        // slot-level static KVs, e.g. pos=top
}

interface SiteConfig {
  id: string; name: string; mode: SiteMode;
  adUnitPaths: Record<string /* slotId */, string>;   // under /6355419/Travel/...
  slots: string[];
  targeting: { static: KeyValues; sections?: Record<string, KeyValues> };
  prebid?: { bidders: BidderRef[]; timeoutMs: number; priceGranularity: PriceBucket[]; floorUsd: number }; // required for prebid+gpt
  consent: { cmpId: number; cmpVersion: number; gdprApplies: boolean; publisherCC: string };
}

interface PageContext { siteId: string; pageType: 'front' | 'article'; section: string; tags: string[]; slug?: string }

interface ResolvedSlot {
  slotId: string; divId: string; adUnitPath: string;
  sizes: Size[];                                // for the current breakpoint
  sizeMapping: Array<{ minWidth: number; sizes: Size[] }>;   // for GPT
  targeting: KeyValues; config: SlotConfig;
}

// ── Consent ──
type ConsentStatus = 'pending' | 'accepted' | 'rejected';
interface ConsentState { status: ConsentStatus; gdprApplies: boolean; tcString?: string; vendorListVersion?: number }

interface ConsentProvider {
  init(): Promise<ConsentState>;          // install __tcfapi, restore stored decision
  getState(): ConsentState;
  whenDecided(): Promise<ConsentState>;   // resolves once status !== 'pending'
  acceptAll(): Promise<ConsentState>;
  rejectAll(): Promise<ConsentState>;
  reset(): void;                          // demo: forget the decision
  onChange(cb: (s: ConsentState) => void): Unsubscribe;
}

// ── Header bidding ──
interface BidInfo {
  bidder: string; cpm: number; currency: string; size?: Size; timeToRespondMs?: number;
  status: 'bid' | 'no-bid' | 'timeout' | 'rejected-floor' | 'blocked-consent';
  mocked: boolean;
}
interface AuctionSlot { divId: string; slotId: string; adUnitPath: string; sizes: Size[] }
interface AuctionResult {
  auctionId: string; durationMs: number; timedOut: boolean;
  bySlot: Record<string /* divId */, { bids: BidInfo[]; winner?: BidInfo; targeting: KeyValues }>;
}

interface HeaderBidder {
  readonly name: string;
  load(opts: { consent: ConsentState; site: SiteConfig; mockBids: boolean }): Promise<void>;  // idempotent
  requestBids(slots: AuctionSlot[], opts: { timeoutMs: number }): Promise<AuctionResult>;   // never rejects; failsafe timeout
  removeSlots(divIds: string[]): void;
}

// ── Ad server ──
interface RenderInfo { divId: string; isEmpty: boolean; size?: Size; lineItemId?: number | null; creativeId?: number | null }

interface AdServer {
  readonly name: string;
  load(opts: { consent: ConsentState; limitedAds: boolean }): Promise<void>;  // idempotent
  setPageTargeting(kv: KeyValues): void;          // clears previous page keys first
  defineSlot(slot: ResolvedSlot): void;
  setSlotTargeting(divId: string, kv: KeyValues, opts?: { clearPrefix?: string }): void;
  display(divId: string): void;                   // registers only (initial load disabled)
  refresh(divIds: string[]): void;                // actually requests
  destroySlots(divIds: string[]): void;
  onEvent(cb: (e: { type: 'requested' | 'rendered' | 'viewable'; info: RenderInfo }) => void): Unsubscribe;
}

// ── Environment (injected; browser APIs only, never vendor globals) ──
interface AdEnv {
  now(): number;
  setTimeout(cb: () => void, ms: number): unknown; clearTimeout(handle: unknown): void;
  createObserver(cb: IntersectionObserverCallback, opts: IntersectionObserverInit): IntersectionObserver;
  getViewportWidth(): number;
  isPageVisible(): boolean;
  onVisibilityChange(cb: () => void): Unsubscribe;
}
```

 (GAM-safe).
- **Sites:** kebab-case unique ids; known mode; known, unique slots; one well-formed `adUnitPath` per slot and none extra; `prebid+gpt` requires a `prebid` block (`gpt-only` may keep one, so switching mode is a one-line change).
- **Prebid:** bidders in `config/bidders.ts` with their required params; bidder `slots` on the site; timeout 100–5000 ms; price buckets ascending with increment > 0; floor ≥ 0.
- **Consent:** `cmpId` integer 2–4095, `cmpVersion` ≥ 1, `publisherCC` two upper-case letters.

### AdManager (`core/ad-manager.ts`)

There is one AdManager per page view.

```ts
class AdManager {
  constructor(deps: {
    site: SiteConfig; page: PageContext;
    consent: ConsentProvider; adServer: AdServer; headerBidder: HeaderBidder | null;
    bus: EventBus<AdEventMap>; env: AdEnv; flags: { mockBids: boolean };
  });
  start(): Promise<void>;
  registerSlot(slotId: string, divId: string, el: HTMLElement): void;
  unregisterSlot(divId: string): void;
  destroy(): void;
}
```

The manager **never branches on `site.mode`**. `runtime.ts` passes `headerBidder = null` for `gpt-only` sites, and the single code path is `result = headerBidder ? await headerBidder.requestBids(...) : EMPTY_RESULT`.

### Event bus (`core/events.ts`)

`EventBus<AdEventMap>` exposes `on(type, cb): Unsubscribe`, `emit(type, payload)` and `history()`. `history()` reads a capped ring buffer, so a panel that opens late can replay what already happened. The bus is the **only** channel the debug panel reads.

| Event | Payload (summary) |
|-------|-------------------|
| `consent:changed` | `ConsentState` |
| `stage` | `'awaiting-consent' \| 'loading-vendors' \| 'ready'` |
| `page:start` / `page:end` | pageViewId, PageContext, page KVs |
| `slot:defined` | divId, slotId, adUnitPath, sizes, breakpoint |
| `slot:lazy` | divId, `'fetch' \| 'render'` |
| `auction:start` / `auction:end` | auctionId, divIds, timeoutMs / `AuctionResult`, mocked |
| `targeting:set` | scope `'page' \| 'slot'`, divId?, KVs |
| `slot:requested` / `slot:rendered` / `slot:viewable` | `RenderInfo` |
| `refresh:fired` / `refresh:skipped` | divId, count / reason |
| `slot:destroyed` | divId |
| `vitals:metric` | name (LCP/CLS/INP), value, rating |
| `error` | source, message |

## 4. Ad flow

```mermaid
sequenceDiagram
    autonumber
    participant Page as Server page (RSC)
    participant UI as AdProvider / AdSlot / ConsentBanner
    participant M as AdManager (core)
    participant C as ConsentProvider (IAB TCF CMP)
    participant HB as HeaderBidder (Prebid)
    participant AS as AdServer (GPT)
    participant Bus as EventBus → AdDebugPanel

    Page->>UI: HTML with .ad-slot containers (heights reserved in CSS)
    UI->>C: init() — install __tcfapi, restore euconsent-v2
    UI->>M: new AdManager(page) · start()
    M->>Bus: stage: awaiting-consent
    M->>C: whenDecided()
    Note over M,AS: No vendor script, no ad request until here
    UI->>C: acceptAll() / rejectAll() (banner click)
    C->>C: load /gvl/vendor-list.json, encode TC string, cmpApi.update()
    C-->>M: ConsentState
    M->>Bus: consent:changed, stage: loading-vendors
    par load once per session
        M->>AS: load() — gpt.js, disableInitialLoad, SRA, limitedAds?, enableServices
    and only if headerBidder != null
        M->>HB: load() — import('prebid.js') + modules, setConfig
    end
    M->>AS: setPageTargeting(site, section, tags, …)
    UI->>M: registerSlot(slotId, divId, el)
    M->>AS: defineSlot(sizeMapping, slot KVs) · display(divId)
    Note over M: eager now / lazy on fetch margin → batch per tick
    opt prebid+gpt
        M->>HB: requestBids(batch, timeout)
        HB-->>M: AuctionResult (hb_pb, hb_bidder, hb_adid)
        M->>Bus: auction:end
    end
    M->>AS: setSlotTargeting(divId, hb_*, clearPrefix 'hb_')
    M->>Bus: targeting:set
    Note over M: in render margin
    M->>AS: refresh(batch) → one SRA request to /gampad/ads
    AS-->>M: requested / rendered / viewable
    M->>Bus: slot:requested, slot:rendered, slot:viewable
    loop viewable refresh (refreshable slots)
        M->>M: canRefresh? ≥50% in view ≥1s, ≥30s since render, < max, tab visible
        M->>HB: requestBids([slot]) (new auction)
        M->>AS: setSlotTargeting(hb_*, refresh=n) · refresh([slot])
        M->>Bus: refresh:fired / refresh:skipped(reason)
    end
```

## 5. Page-load sequence

1. **Server render.** The page is a server component. Each `<AdSlot>` renders `<div class="ad-slot" id={divId} style="--h-m:…; --h-t:…; --h-d:…">` with an "Advertisement" label. The `globals.css` media queries, which use the same breakpoints as `config/breakpoints.ts` (a unit test checks they match), set a fixed `height` equal to the largest size height at each breakpoint, with `overflow: hidden`. A height of 0 means the slot is not served at that breakpoint. The divId is `ad-${slotId}-${useId()}`, unique even while an old route stays mounted. The article renderer inserts the in-article slot after paragraph 3.
2. **Hydration.** `[site]/layout` mounts `ConsentBanner` and `AdDebugPanel`. `runtime.getRuntime()` is a session singleton that creates the bus and `IabTcfConsent`. `consent.init()` installs `window.__tcfapi` through `CmpApi` and restores a stored `euconsent-v2` if one exists. If none does, it calls `cmpApi.update('', true)` and the banner (fixed-position, no CLS) appears.
3. **Consent gate.** The page's `<AdProvider page={ctx}>` creates the AdManager and calls `start()`, which emits `stage: awaiting-consent` and awaits `consent.whenDecided()`. The banner calls `acceptAll()` or `rejectAll()`. Either one encodes a TC string, persists it, calls `cmpApi.update(tc, false)` and emits `consent:changed`.
4. **Vendor load**, in parallel and once per session:
   - `adServer.load()` injects `gpt.js` and runs `disableInitialLoad()`, `enableSingleRequest()` and `setPrivacySettings({ limitedAds: status === 'rejected' })`, then `enableServices()`.
   - When a header bidder is present, `headerBidder.load()` runs dynamic `import()` of `prebid.js`, `appnexusBidAdapter`, `consentManagementTcf`, `tcfControl`, `gptPreAuction` and `priceFloors`, plus `debugging` only with `?adsmock=1`. Then it runs `processQueue()` and `setConfig({ bidderTimeout, priceGranularity: custom buckets, floors, consentManagement: { gdpr: { cmpApi: 'iab', timeout } } })`.
5. **Page targeting.** `adServer.setPageTargeting(buildPageTargeting(site, page))` emits `targeting:set` (page) and `page:start`.
6. **Slot definition.** `AdSlot` effects call `registerSlot()`, which is queued until vendors are ready. The manager resolves the breakpoint and skips slots that have no sizes there. It runs `defineSlot()` (sizeMapping + slot KVs), then `display(divId)`, and emits `slot:defined`.
7. **Auction.** Eager slots get a fetch trigger immediately; lazy slots get one on the fetch-margin intersection. `batching.ts` coalesces triggers in the same tick into one auction. `requestBids()` returns, then `setSlotTargeting(divId, result.targeting, { clearPrefix: 'hb_' })` runs. Events: `auction:start`, `auction:end`, `targeting:set`.
8. **Render.** Once the slot is inside its render margin and its auction has finished, `adServer.refresh(batch)` runs. With SRA, the eager above-the-fold batch is one GAM request. GPT events map to `slot:requested`, `slot:rendered` and `slot:viewable`, and a rendered slot starts its refresh tracker.

## 6. Route-change sequence

With `cacheComponents`, Next.js keeps the route you leave mounted but **hidden in React `<Activity>`**. It runs the effect cleanups for that route and leaves its DOM in place. In one React commit, all cleanups run before the new tree's effects.

1. The reader clicks a `<Link>` to another article or site.
2. The old `AdSlot` cleanups call `manager.unregisterSlot(divId)`: unobserve, clear the refresh timers and drop pending batch entries.
3. The old `AdProvider` cleanup calls `manager.destroy()`. That runs `adServer.destroySlots(all)` and `headerBidder.removeSlots(all)`, and sets the `destroyed` flag so in-flight auction results are discarded. It emits `slot:destroyed` × n and `page:end`.
4. The new page's effects create a **new AdManager** for the new `PageContext`. Consent is already decided and the vendors are already loaded, so `start()` runs steps 5–8 straight away. New page targeting replaces the old.
5. **Back/forward:** the hidden route becomes visible and its effects run again. That creates a fresh AdManager that re-defines slots on the existing (unique) divs, so creatives are never stale.
6. **Cross-site navigation** (prebid+gpt → gpt-only): Prebid stays loaded but unused, because the new manager receives `headerBidder = null`.

## 7. Lazy-load rules (`features/lazy-load.ts`)

- Per slot: `lazy: false` (eager) or `{ fetchMarginPct, renderMarginPct }`, as a percentage of the viewport height mapped to IntersectionObserver `rootMargin`. Validation enforces `fetch ≥ render ≥ 0`.
- There is one shared observer per distinct margin.
- **Fetch trigger** runs the header-bidder auction and sets targeting. **Render trigger** runs `adServer.refresh()`, but only after that slot's auction has settled. If the render trigger arrives first, it waits.
- Slots are unobserved after triggering, and on unregister/destroy.

## 8. Refresh rules (`features/refresh.ts`)

The pure function `canRefresh(state, cfg, now): { ok: true } | { ok: false; reason }` allows a refresh only if all of these hold:

1. The slot config has `refresh !== false`. Only `rail-halfpage` and `below-fold` are refreshable.
2. `refreshCount < maxRefreshes` (default 5).
3. `now − lastRenderAt ≥ minIntervalMs`. Validation rejects values under **30 000 ms**.
4. The slot has been continuously **≥ 50 % in view** (IO thresholds `[0, 0.5]`) for **≥ 1 000 ms**.
5. The tab is visible. `visibilitychange` to hidden resets the in-view timer and clears scheduled timers. On return, eligibility is re-evaluated.
6. No auction or request is in flight for that slot.

The tracker schedules a single timer at `max(lastRenderAt + minIntervalMs, viewStart + viewDurationMs)`. When it fires it re-checks the rules, then runs a **new auction**. Then it sets `hb_*` (clearing the old keys) and `refresh=<n>`, calls `adServer.refresh([divId])`, and emits `refresh:fired`. Each rule that fails emits `refresh:skipped` with its reason. Empty renders can still refresh, and containers never collapse.

## 9. Targeting (`features/targeting.ts`)

- **Page level:** `site`, `section`, `pagetype`, `slug` and `tags[]`, merged with `site.targeting.static` and `site.targeting.sections[section]`.
- **Slot level:** `pos` (from slot config), `refresh` (count), plus the header-bidder keys `hb_pb`, `hb_bidder`, `hb_adid` and `hb_size`.
- **Elections by config only:** `daily-ledger.targeting.sections.elections = { campaign_group: 'elections' }`. A GAM line item that targets `campaign_group=elections` (or `section=elections`) then runs only on elections pages. No code change is needed.
- Values are lowercased and made slug-safe, truncated to GAM's key/value length limits, and arrays are capped in length.

## 10. Consent: producing a valid TCF v2.2 TC string

**Choice:** we encode the TC string with `@iabtechlabtcf/core` (`GVL` → `TCModel` → `TCString.encode`) against a **local snapshot of the official Global Vendor List v3** at `public/gvl/vendor-list.json`. To load it we set `GVL.baseUrl = '/gvl/'` and call `new GVL('LATEST')`. `@iabtechlabtcf/cmpapi` (`CmpApi`) exposes `window.__tcfapi`.

- **Accept all:** `tcModel.setAll()` sets every purpose, special feature and vendor in the GVL.
- **Reject all:** `tcModel.unsetAll()` leaves no consents and no legitimate interests.
- **Both** set `cmpId`, `cmpVersion`, `consentScreen`, `consentLanguage`, `publisherCountryCode`, `isServiceSpecific = true`, and `policyVersion`/`vendorListVersion` from the GVL.
- **Persistence:** the string goes in the `euconsent-v2` cookie plus localStorage. On reload it is decoded and reused while its policy version matches. Otherwise the banner shows again.
- **Fetch timing:** the GVL is fetched from our own origin **only when the reader clicks**, so it is never an ad request and never happens on page load.

**Why:**
- The official GVL host is not meant for direct cross-origin page fetches. Real CMPs host or proxy their own copy, and a committed snapshot is the simplest version of that.
- A hard-coded TC string would go stale and could not express "reject".
- A server proxy route adds moving parts for no demo value.

`scripts/update-gvl.mjs` refreshes the snapshot by hand. `gdprApplies` comes from site config. It is `true` in the demo, so every reader goes through the full TCF path.

## 11. Known limitations

1. **No Prebid line items on Google's test network.** `/6355419/Travel/...` has no line items keyed on `hb_pb`, so GPT serves Google's own test creative even when AppNexus or a mocked bid wins. The demo still proves the integration in three ways:
   - The debug panel shows each auction (bidders, CPM, timings, timeouts, winner) and the exact `hb_pb`/`hb_bidder`/`hb_adid` set on the GPT slot **before** `refresh()`.
   - An E2E test intercepts `securepubads.g.doubleclick.net/gampad/ads` and asserts that the slot targeting param (`prev_scp`) contains `hb_bidder=…&hb_pb=…` and that the page targeting param (`cust_params`) contains `site=…&section=…`.
   - Event ordering is asserted: `auction:end` → `targeting:set` → `slot:requested`.

   In production, Prebid line items plus the Prebid Universal Creative would render the `hb_adid` creative. Nothing in this codebase would change.
2. **Unregistered CMP ID.** A real CMP needs an IAB-registered `cmpId`, and the demo uses `4095`: the largest id a TC string can hold (12 bits), well above the registered range. The CMP API rejects ids below 2. Google may treat the TC string as invalid and serve fewer or no ads. This is checked in a spike (M5/M7). The documented fallback is `consent.gdprApplies: false` per site. E2E asserts on requests, not on fill.
3. **AppNexus test placement `13144370` is not always reliable.** `?adsmock=1` injects bids through Prebid's `debugging` module, and the panel labels them **MOCKED**. E2E always uses it.
4. **Bids are never rendered by Prebid,** so they are never marked as used. Every refresh runs a fresh auction anyway.
5. **Breakpoint is resolved when a slot is defined.** After a resize, GPT size mapping still applies on refresh, and Prebid sizes are recomputed per auction. A slot that becomes eligible only after resizing (the rail, mobile → desktop) waits until the next navigation.
6. **SRA batches only the slots requested together.** Lazy slots go as their own requests.
7. **Test-network fill sizes vary.** Fixed-height containers keep CLS at 0 regardless of creative size or no-fill.
8. **E2E needs the real internet** for `gpt.js` and GAM, and ad blockers break the demo. Consent-gating assertions use request interception, so they are deterministic.
9. **There are only two modes.** A custom wrapper would be one more `HeaderBidder` implementation (`providers/<wrapper>/`) plus a `SiteMode` value. Core and features stay unchanged.
10. **One consent decision per origin,** shared by both demo publications. A real network has one CMP state per domain.

## 12. Decisions & trade-offs

| Decision | Why | Trade-off |
|----------|-----|-----------|
| Vendors behind 3 small interfaces; mode resolved once in `runtime.ts` by passing `headerBidder` or `null` | Core is identical for every site type; fakes make AdManager unit-testable | Vendor-specific extras (e.g. GPT `slotOnload`) must be mapped into `RenderInfo` or dropped |
| Prebid returns targeting; **core** pushes it to GPT via `setSlotTargeting` (not `pbjs.setTargetingForGPTAsync`) | Prebid provider never touches `googletag`; the same path works for any bidder/ad server pair | Re-implements a small slice of Prebid's GPT glue; `gptPreAuction` still used for GPID |
| One AdManager **per page view**, vendors loaded **once per session** | Route changes become "destroy old manager, create new one", with no shared mutable slot state | Slightly more setup per navigation (negligible) |
| `useId()`-based div ids | Activity keeps old routes in the DOM; ids must never collide | Div ids are not human-pretty (slot id is still the prefix) |
| Fixed `height` (not `min-height`) per breakpoint in server CSS | CLS = 0 by construction, before JS; no collapse on no-fill | Smaller creatives leave whitespace; no-fill shows an empty labelled box |
| Local GVL snapshot + `@iabtechlabtcf/core` encoding | Valid v2.2 strings, no backend, deterministic tests | Snapshot must be refreshed by hand; unregistered CMP ID (see limitations) |
| Reject → limited ads (`setPrivacySettings({ limitedAds })`) + Prebid `tcfControl` enforcement | Realistic publisher behaviour; shows bids blocked by TCF in the panel | Fill on reject depends on Google's limited-ads eligibility |
| Mock bids only via `?adsmock=1` | Real test bids attempted by default; deterministic E2E on demand; explicitly labelled | Two code paths to describe in the panel (real vs mocked) |
| Viewability via our own IntersectionObserver instead of GPT `impressionViewable` | Vendor-agnostic, testable with a fake observer, same rule for any ad server | Our measurement can differ slightly from Google's viewability numbers |
| Hand-written config validation (no zod) | Small surface, no dependency, clear error messages | More code than a schema library if config grows a lot |
| Typed event bus with replay buffer as the only debug channel | Debug panel is fully decoupled; opening it late still shows history | Every observable fact must be emitted explicitly |
| `ensureStatic = 'navigation'` on `app/[site]/layout.tsx`; every site and slug listed in `generateStaticParams` | Pages are fully static, and the build fails if one starts reading request-time data. Unknown slugs get a real 404 (without it, Cache Components streams a 200 App Shell first) | Content changes need a rebuild, which is fine for mock content |
| No state library | The only shared state is the bus and the runtime singleton | — |

## 13. Testing strategy

- **Vitest (unit, jsdom):**
  - config validation;
  - targeting building and sanitising, including the elections rule;
  - breakpoints and reserved heights, plus a check that the CSS breakpoints match config;
  - `canRefresh` and the refresh tracker with a fake clock (every skip reason, hidden tab, max count);
  - lazy-load with a fake IntersectionObserver;
  - consent encode/decode round-trip;
  - **AdManager orchestration with fake providers:** nothing before consent; auction → targeting → refresh order; gpt-only path; destroy cancels in-flight work; late auction results are ignored;
  - debug panel rendering from bus events.
- **Playwright (E2E, Chromium desktop + mobile projects):**
  - **No ad-network requests before consent** (doubleclick, googlesyndication, adnxs, and Prebid chunks after the banner is shown);
  - slots render iframes after Accept;
  - the gampad request carries `hb_*` and page KVs (`?adsmock=1`);
  - route change destroys and re-creates slots;
  - **CLS = 0**, from a layout-shift PerformanceObserver across scroll and render;
  - `?adsdebug=1` shows the panel.

## 14. Milestones

Each milestone ends with lint, typecheck and tests passing, then one commit on `feat/adstack-lab`.

| # | Milestone | Proves / tests |
|---|-----------|----------------|
| M0 | `CLAUDE.md` + this document | docs only |
| M1 | Tooling: pin `@iabtechlabtcf/cmpapi` exactly; `vitest.config.ts`, `playwright.config.ts` (webServer = build + start); scripts `test`, `test:e2e`, `typecheck`; `.github/workflows/ci.yml` | sample test passes; CI green |
| M2 | Content + routes: `src/content`, `/`, `/[site]`, `/[site]/[slug]` (`generateStaticParams`, `notFound`), Elections section | E2E smoke: routes render |
| M3 | Ad config + `types.ts` + `validate.ts` | invalid configs rejected (refresh < 30 s, fetch < render, unknown slot, missing adUnitPath, prebid block required for `prebid+gpt`) |
| M4 | `events.ts`, `features/breakpoints.ts`, `features/targeting.ts`, `AdSlot` reserved containers + CSS | bus typing/history, KV building + elections rule, reserved heights, CSS ↔ config breakpoints; E2E CLS = 0 with empty slots |
| M5 | `consent/iab-tcf` + GVL snapshot + `ConsentBanner` | encode → decode round-trip, persistence; E2E `__tcfapi('getTCData')` returns a tcString after click; CMP-ID spike |
| M6 | `AdManager` + `batching.ts` + `testing/fakes.ts` | consent gate, ordering, gpt-only path, destroy/late-result handling |
| M7 | GPT provider + `runtime.ts` + `AdProvider`; Pitchside end to end; route change | E2E: no ad requests before consent; slots render; route change re-creates slots, no duplicate ids |
| M8 | Prebid provider (dynamic import, modules, granularity, floor, timeout, `tcfControl`) + `?adsmock=1` | E2E on Daily Ledger: gampad carries `hb_bidder`/`hb_pb`; reject → limited ads + bids blocked by TCF |
| M9 | `features/lazy-load.ts` wired | fake-IO unit tests; E2E: below-fold requested only after scroll |
| M10 | `features/refresh.ts` wired | fake-clock unit tests for every rule; E2E with a short test-only interval |
| M11 | `AdDebugPanel` + `useWebVitals` | RTL test from bus events; E2E `?adsdebug=1` shows consent, bids, targeting, LCP/CLS/INP |
| M12 | Polish: README, CLS E2E on both sites × desktop/mobile, doc updates | full suite green |
