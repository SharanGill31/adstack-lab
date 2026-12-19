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
| `daily-ledger` | The Daily Ledger | `prebid+gpt` | news, **elections**, business |
| `pitchside`    | Pitchside        | `gpt-only`   | football, cricket, tennis |

Routes: `/` lists the publications, `/[site]` is the front page and `/[site]/[slug]` is a server-rendered article.

Slots:

| Slot id           | Mobile (<768) | Tablet (768–1023) | Desktop (≥1024) | Lazy (fetch/render % viewport) | Refresh |
|-------------------|---------------|-------------------|-----------------|--------------------------------|---------|
| `top-leaderboard` | 320x50        | 728x90            | 728x90          | eager                          | no      |
| `rail-mpu`        | –             | –                 | 300x250         | eager                          | no      |
| `rail-halfpage`   | –             | –                 | 300x600, 300x250 | eager                         | yes     |
| `in-article`      | 300x250       | 300x250           | 300x250         | 100 / 25                       | no      |
| `below-fold`      | 300x250       | 728x90            | 728x90          | 150 / 50                       | yes     |

The in-article slot sits after paragraph 3.

## 2. Folder tree

```
.github/workflows/ci.yml            lint, typecheck, vitest, playwright
docs/ARCHITECTURE.md
CLAUDE.md
public/gvl/vendor-list.json         GVL v3 snapshot: all purposes and texts, only our partners' vendors
scripts/update-gvl.mjs              refreshes the snapshot by hand: npm run gvl:update (never at runtime)
e2e/                                one spec per area: routes, consent, ad-slots, ads-gpt, ads-prebid, lazy-load,
                                    refresh, debug-panel, cls; helpers/ for network, TCF and layout shift
vitest.config.mts  playwright.config.ts
src/
  app/
    layout.tsx                      root html/body
    page.tsx                        /  (publication list)
    [site]/layout.tsx               site chrome + <ConsentBanner/> + <AdDebugPanel/>
    [site]/page.tsx                 front page (server)
    [site]/[slug]/page.tsx          article (server; generateStaticParams)
    globals.css                     .ad-slot reserved-height rules (breakpoint media queries)
  components/                       site chrome: ArticleBody, ArticleCard
  content/                          mock data: sites.ts, articles/ledger.ts, articles/pitchside.ts; accessors in index.ts
  ads/
    core/
      types.ts                      all interfaces and domain types
      events.ts                     typed EventBus + AdEventMap
      ad-manager.ts                 orchestration for one page view
    features/                       pure TS, no vendor globals
      breakpoints.ts                resolve breakpoint; sizes per breakpoint; max reserved height
      targeting.ts                  build page/slot key-values; sanitize to GAM limits
      lazy-load.ts                  IntersectionObserver registry (fetch + render margins)
      refresh.ts                    viewability tracker + pure canRefresh() rules
      batching.ts                   coalesce slot requests in one tick into one auction
      debug-state.ts                bus events → what the debug panel shows
    config/
      breakpoints.ts  slots.ts  bidders.ts  sites.ts  prebid.ts
      validate.ts                   hand-written validation (run at module load + in tests)
      index.ts                      getSiteConfig(siteId): resolved + validated
    runtime.ts                      composition root: the only module that creates concrete providers;
                                    session singletons (bus, consent, vendors) kept across navigations
    browser-env.ts                  AdEnv impl: the real clock, timers, observers and visibility
    consent/iab-tcf/
      iab-tcf-consent.ts            ConsentProvider: CmpApi (__tcfapi) + TCModel/TCString
      storage.ts                    euconsent-v2 cookie + localStorage (memoryStorage for tests)
      vendors.json                  disclosed partners: Google (755), Xandr (32)
    providers/
      gpt/gpt-ad-server.ts          AdServer impl
      prebid/prebid-header-bidder.ts HeaderBidder impl: config, auctions, results
      prebid/load-prebid.ts         dynamic import of the bundle (+ debugging module when mocking)
      prebid/prebid-bundle.ts       Prebid core + modules, one lazy chunk
      prebid/mock-bids.ts           debugging-module intercept rules (?adsmock=1)
    testing/fakes.ts                FakeConsent, FakeAdServer, FakeHeaderBidder, FakeEnv
    react/
      AdProvider.tsx  AdSlot.tsx  ConsentBanner.tsx  AdDebugPanel.tsx  DebugPanelView.tsx  useWebVitals.ts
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
  getElement(id: string): Element | null;         // only to hand to an observer
  getViewportWidth(): number;
  isPageVisible(): boolean;
  onVisibilityChange(cb: () => void): Unsubscribe;
}
```

`src/ads/core/types.ts` is the source of truth. The block above is a summary.

The architecture rule is enforced by ESLint (`eslint.config.mjs`). In `src/ads/core`, `features` and `config` (tests excluded):
- imports of React, Next, vendor packages, providers, consent, react, runtime and testing are errors;
- the globals `window`, `document`, `googletag`, `pbjs`, `__tcfapi` and `localStorage` are errors;
- `Date.now()` is an error, because time comes from `AdEnv.now()`.

### Config validation

`config/validate.ts` checks every rule below. `config/index.ts` calls `assertValidAdConfig` when it is first imported, so a bad config fails the build and every test, never a live page. Every error is reported at once.

- **Breakpoints:** exactly mobile, tablet, desktop, in that order; start at 0; widths strictly increasing.
- **Slots:** kebab-case unique ids; at least one breakpoint with sizes; sizes are positive integers; lazy `fetch ≥ render ≥ 0`; refresh `minIntervalMs ≥ 30 000`, `viewDurationMs ≥ 1 000`, `0 < viewThreshold ≤ 1`, integer `maxRefreshes ≥ 1`.
- **Targeting:** keys `^[a-z][a-z0-9_]{0,19}$`, values `^[a-z0-9_.+-]{1,40}$` (GAM-safe).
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
    bus: EventBus; env: AdEnv;
    breakpoints: BreakpointConfig[]; slotCatalog: SlotConfig[];   // from config; injectable for tests
    flags?: { mockBids?: boolean };
    pageViewId?: string;                                          // default pv-<n>
    schedule?: (fn: () => void) => void;                          // batch scheduler, default queueMicrotask
  });
  readonly pageViewId: string;
  start(): Promise<void>;
  registerSlot(slotId: string, divId: string): void;   // safe before start() or consent: queued
  unregisterSlot(divId: string): void;
  destroy(): void;                                      // idempotent
}
```

The manager **never branches on `site.mode`**. `src/ads/runtime.ts` passes `headerBidder = null` for `gpt-only` sites. Auctions then simply don't run, and the same batching and request path follows.

Each slot moves through two steps. Eager slots take both as soon as they are defined; lazy slots take each one when they reach its margin (§ 7):
- **Fetch:** the slot joins this tick's auction batch. One `requestBids` call covers the batch, then `setSlotTargeting(divId, hb_*, { clearPrefix: 'hb_' })` runs for each slot still registered.
- **Render:** once the slot's auction is done, it joins this tick's request batch, and one `refresh(ids)` call goes out (SRA). A slot is requested at most once per page load; a viewable refresh (§ 8) sends it through both steps again.

**Guards and failures:**
- After every `await`, the manager checks a `destroyed` flag, so late consent or auction results for a page that has gone are ignored.
- A slot unregistered mid-auction is dropped from targeting and the request.
- If the header bidder fails to load, an `error` event is emitted and the page continues with no auctions.
- If the ad server fails to load, an `error` event is emitted and the page view stops before `page:start`.
- If `requestBids` throws (against its contract), the slot gets empty targeting (which clears stale `hb_*`) and is still requested.
- Ad server events are forwarded to the bus only for this page view's own slots.

### Event bus (`core/events.ts`)

`new EventBus({ now, capacity?, onListenerError? })` exposes `on(type, cb): Unsubscribe`, `onAny(cb): Unsubscribe`, `emit(type, payload)` and `history()`. Payloads are typed by `AdEventMap`, and a recorded `AdEvent` is a union discriminated on `type`. `history()` returns a copy of a capped ring buffer (default 500 events), so a panel that opens late can replay what already happened. The clock is injected. A listener that throws is reported through `onListenerError` and never stops other listeners or the emitter. The bus is the **only** channel the debug panel reads.

| Event | Payload (summary) |
|-------|-------------------|
| `consent:changed` | `ConsentState` |
| `stage` | `'awaiting-consent' \| 'loading-vendors' \| 'ready'` |
| `page:start` / `page:end` | pageViewId, PageContext, page KVs |
| `slot:defined` | divId, slotId, adUnitPath, sizes, breakpoint, slot KVs |
| `slot:skipped` | divId, slotId, reason (e.g. no sizes at this breakpoint) |
| `slot:lazy` | divId, `'fetch' \| 'render'` |
| `auction:start` / `auction:end` | bidder, divIds, timeoutMs / bidder, divIds, `AuctionResult`, mocked |
| `targeting:set` | scope `'page' \| 'slot'`, divId?, KVs |
| `slot:requested` / `slot:rendered` / `slot:viewable` | `RenderInfo` |
| `refresh:fired` / `refresh:skipped` | divId, count / reason |
| `slot:destroyed` | divId |
| `vitals:metric` | name (LCP/CLS/INP), value, rating |
| `error` | source, message |

### Debug panel (`?adsdebug=1`)

`AdDebugPanel` is mounted in `[site]/layout`. Only when the flag is set does it import `DebugPanelView` and `web-vitals`, so other readers never download them. The view replays `bus.history()` and then follows `onAny()`. The pure reducer `reduceDebugState` (`features/debug-state.ts`) turns the events into what is shown: consent, stage, web vitals, page targeting, every slot with its bids and key-values, errors, and the last 100 events.

- It is fixed to the viewport and sits below the consent banner. Content moving inside a fixed element still counts as layout shift, so the panel re-creates its body on every event: new elements cannot shift. Its own updates therefore never show up in the CLS it reports.
- A priced bid from `?adsmock=1` is labelled **MOCKED**. A bidder blocked by consent is not, because it was never asked.
- `useWebVitals` emits `vitals:metric` on every change of LCP, CLS and INP. They describe the full page load and are not reset by client-side navigation. Clicks on the panel count towards INP.
- The flags are read once per session, so the panel stays through client-side navigation.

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
    UI->>C: init() — install __tcfapi, restore the stored TC string
    UI->>M: new AdManager(page) · start()
    M->>Bus: stage: awaiting-consent
    M->>C: whenDecided()
    Note over M,AS: No vendor script, no ad request until here
    UI->>C: acceptAll() / rejectAll() (banner click)
    C->>C: load /gvl/vendor-list.json, encode TC string, cmpApi.update()
    C-->>M: ConsentState
    M->>Bus: consent:changed, stage: loading-vendors
    par load once per session
        M->>AS: load() — gpt.js, disableInitialLoad, SRA, enableServices (limited ads come from the TC string)
    and only if headerBidder != null
        M->>HB: load() — import('prebid.js') + modules, setConfig
    end
    M->>AS: setPageTargeting(site, section, tags, …)
    UI->>M: registerSlot(slotId, divId)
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

1. **Server render.** The page is a server component. Each `<AdSlot siteId pageKey slot>` renders `<div class="ad-slot" id={divId} data-ad-slot={slotId} style="--ad-h-mobile:…; --ad-d-mobile:…; …">` with an "Advertisement" label positioned behind the creative, so it adds no height. The `globals.css` media queries, which use the same breakpoints as `config/breakpoints.ts` (a unit test checks they match), set a fixed `height` equal to the largest size height at each breakpoint, with `overflow: hidden`. A breakpoint with no sizes gets `display: none` (`--ad-d-*`). The divId is `ad-<siteId>-<pageKey>-<slotId>` (`features/breakpoints.ts#slotDivId`), where pageKey is the article slug or `front`. It is unique even while an old route stays mounted. The article renderer inserts the in-article slot after paragraph 3.
2. **Hydration.** `[site]/layout` mounts `ConsentBanner` and `AdDebugPanel`. `getAdRuntime()` in `src/ads/runtime.ts` is a session singleton holding the bus, `IabTcfConsent`, `GptAdServer`, the browser `AdEnv` and the URL flags. `consent.init()` installs `window.__tcfapi` through `CmpApi` and restores a stored decision if there is one. If there isn't, it calls `cmpApi.update('', true)` and the fixed-position banner appears (no CLS).
3. **Consent gate.** Each page wraps its content in `<AdProvider page={ctx}>`. Each `<AdSlot>` renders a client `<AdSlotRegistrar>` inside its container. Child effects run before the provider's own effect, so registrars register with the provider's `SlotRegistry` first. The provider's effect then creates the AdManager through `runtime.createManager(page)`, hands it the registry, and calls `start()`. `start()` emits `stage: awaiting-consent` and awaits `consent.whenDecided()`. The banner calls `acceptAll()` or `rejectAll()`. Either one encodes a TC string, persists it, calls `cmpApi.update(tc, false)` and emits `consent:changed`.
4. **Vendor load**, in parallel and once per session:
   - `adServer.load()` injects `gpt.js` from `securepubads.g.doubleclick.net`, runs `disableInitialLoad()` and `enableSingleRequest()`, subscribes to `slotRequested`, `slotRenderEnded` and `impressionViewable`, then calls `enableServices()`. It does **not** call `setPrivacySettings({ limitedAds })`. With a TCF CMP, GPT derives limited ads from the TC string. Google documents the manual call as only for publishers without a CMP, and ignores it (with a warning) from the standard URL. Observed: after Reject, GPT sends the ad request to the cookieless `pagead2.googlesyndication.com/gampad/ads` instead of `securepubads.g.doubleclick.net`, and E2E asserts this.
   - When a header bidder is present, `headerBidder.load()` runs dynamic `import()` of `prebid.js`, `appnexusBidAdapter`, `consentManagementTcf`, `tcfControl`, `gptPreAuction` and `priceFloors`, plus `debugging` only with `?adsmock=1`. Then it runs `processQueue()` and `setConfig()`: the TCF rules once per session, and the site's bidder timeout, price buckets and floor whenever the site changes. Three settings matter:
     - `defaultGdprScope` comes from site config. Prebid's own default treats a CMP that does not answer as "GDPR does not apply", which would let bids through.
     - `targetingControls.presetGPTTargeting: false`, because core is the only writer of slot targeting.
     - Prebid saves its debugging config in `sessionStorage` and restores it when evaluated. The provider deletes it before every import, so `?adsmock=1` never outlives the URL flag.
   - **Reject in Prebid:** the auction still runs, but `tcfControl` drops every bidder without consent before any request, mocked bids included. The slot reports `blocked-consent`, gets no `hb_*`, and GPT makes its limited-ads request as usual.
5. **Page targeting.** `adServer.setPageTargeting(buildPageTargeting(site, page))` emits `targeting:set` (page) and `page:start`.
6. **Slot definition.** `AdSlot` effects call `registerSlot()`, which is queued until vendors are ready. The manager resolves the breakpoint and skips slots that have no sizes there. It runs `defineSlot()` (sizeMapping + slot KVs), then `display(divId)`, and emits `slot:defined`.
7. **Auction.** Eager slots get a fetch trigger immediately; lazy slots get one on the fetch-margin intersection. `batching.ts` coalesces triggers in the same tick into one auction. `requestBids()` returns, then `setSlotTargeting(divId, result.targeting, { clearPrefix: 'hb_' })` runs. Events: `auction:start`, `auction:end`, `targeting:set`.
8. **Render.** Once the slot is inside its render margin and its auction has finished, `adServer.refresh(batch)` runs. With SRA, the eager above-the-fold batch is one GAM request. GPT events map to `slot:requested`, `slot:rendered` and `slot:viewable`, and a rendered slot starts its refresh tracker.

## 6. Route-change sequence

With `cacheComponents`, Next.js keeps the route you leave mounted but **hidden in React `<Activity>`**. It runs the effect cleanups for that route and leaves its DOM in place. In one React commit, all cleanups run before the new tree's effects.

1. The reader clicks a `<Link>` to another article or site.
2. The old `AdSlotRegistrar` cleanups call `registry.unregister(divId)`, which calls `manager.unregisterSlot(divId)`: unobserve, clear the refresh timers and drop pending batch entries.
3. The old `AdProvider` cleanup calls `manager.destroy()`. That runs `adServer.destroySlots(all)` and `headerBidder.removeSlots(all)`, and sets the `destroyed` flag so in-flight auction results are discarded. It emits `slot:destroyed` × n and `page:end`.
4. The new page's effects create a **new AdManager** for the new `PageContext`. Consent is already decided and the vendors are already loaded, so `start()` runs steps 5–8 straight away. New page targeting replaces the old. E2E checks that after navigation GPT holds only the new page's slots, and that no `.ad-slot` id repeats in the document.
5. **Back/forward:** the hidden route becomes visible and its effects run again. That creates a fresh AdManager that re-defines slots on the existing (unique) divs, so creatives are never stale.
6. **Cross-site navigation** (prebid+gpt → gpt-only): Prebid stays loaded but unused, because the new manager receives `headerBidder = null`.

## 7. Lazy-load rules (`features/lazy-load.ts`)

- Per slot: `lazy: false` (eager) or `{ fetchMarginPct, renderMarginPct }`, as a percentage of the viewport height mapped to IntersectionObserver `rootMargin`. Validation enforces `fetch ≥ render ≥ 0`.
- There is one shared observer per distinct margin. The percentage is passed straight to `rootMargin`, so a resize needs no handling.
- Lazy slots are defined in GPT with the rest of the page, so targeting and SRA setup are the same. Only the auction and the request wait.
- If a slot's container cannot be found there is nothing to observe, so it loads at once.
- **Fetch trigger** runs the header-bidder auction and sets targeting. **Render trigger** runs `adServer.refresh()`, but only after that slot's auction has settled. If the render trigger arrives first, it waits.
- Slots are unobserved after triggering, and on unregister/destroy.

## 8. Refresh rules (`features/refresh.ts`)

The pure function `canRefresh(state, config, now): { ok: true } | { ok: false; reason }` allows a refresh only if all of these hold:

1. The slot config has `refresh !== false`. Only `rail-halfpage` and `below-fold` are refreshable.
2. `refreshCount < maxRefreshes` (default 5).
3. `now − lastRenderAt ≥ minIntervalMs`. Validation rejects values under **30 000 ms**.
4. The slot has been continuously **≥ 50 % in view** (one shared IntersectionObserver per distinct `viewThreshold`) for **≥ 1 000 ms**.
5. The tab is visible. `visibilitychange` to hidden resets the in-view time and cancels the scheduled timer. On return, eligibility is re-evaluated.
6. No auction or request is in flight for that slot.

The tracker (`createRefreshTracker`) starts with a slot's first render and keeps a single timer per slot, at `max(lastRenderAt + minIntervalMs, inViewSince + viewDurationMs)`. When it fires, the rules are checked again. If they pass, the manager sets `refresh=<n>`, runs a **new auction**, sets the new `hb_*` (clearing the old keys), calls `adServer.refresh([divId])` and emits `refresh:fired`.

- **Skips:** `refresh:skipped` is emitted with its reason when a due slot is blocked, when hiding the tab cancels a pending refresh, and once when a slot reaches `maxRefreshes`. A slot skipped for being out of view is planned again when it returns.
- **In flight** lasts until the ad server reports the render. If that never comes, the slot does not refresh again.
- Empty renders can still refresh, and containers never collapse.

## 9. Targeting (`features/targeting.ts`)

- **Page level:** `site`, `section`, `pagetype`, `slug` and `tags[]`, merged with `site.targeting.static` and `site.targeting.sections[section]`.
- **Slot level:** `pos` (from slot config), `refresh` (count), plus the keys the header bidder returns, such as `hb_pb`, `hb_bidder`, `hb_adid` and `hb_size`.
- **Elections by config only:** `daily-ledger.targeting.sections.elections = { campaign_group: 'elections' }`. A GAM line item that targets `campaign_group=elections` (or `section=elections`) then runs only on elections pages. No code change is needed.
- Values are lowercased and made slug-safe, truncated to GAM's key/value length limits, and arrays are capped in length.

## 10. Consent: producing a valid TCF v2.2 TC string

**Choice:** we encode the TC string with `@iabtechlabtcf/core` (`GVL` → `TCModel` → `TCString.encode`) against a **same-origin snapshot of the official Global Vendor List v3** at `public/gvl/vendor-list.json`, loaded with `GVL.baseUrl = '/gvl/'` and `new GVL('LATEST')`. `@iabtechlabtcf/cmpapi` (`CmpApi`, one per page) exposes `window.__tcfapi`. The implementation is `src/ads/consent/iab-tcf/iab-tcf-consent.ts`.

- **Snapshot:** every purpose, special purpose, feature, stack and text from the official list, but only the vendors in `consent/iab-tcf/vendors.json`: Google Advertising Products (755) and Xandr (32). The vendor list version (190) and policy version (5) are the real ones, so strings are valid. The file is 45 KB instead of 957 KB. The banner names the same partners.
- **Accept all:** `setAllVendorsDisclosed()`, then `setAll()`. The library applies the TCF 2.2 rules on encode: no legitimate interest for purposes 1 and 3–6, and no signal for a purpose a vendor did not declare.
- **Reject all:** `setAllVendorsDisclosed()`, then `unsetAll()`: no consents and no legitimate interests.
- **Both** set `cmpId` 4095, `cmpVersion`, `consentScreen`, `consentLanguage` EN, `publisherCountryCode` and `isServiceSpecific = true`. The vendor list version and policy version come from the GVL. Service-specific strings include the disclosed-vendors segment.
- **Persistence:** localStorage (`adstack.tcf`) plus the `euconsent-v2` cookie (13 months, `SameSite=Lax`). On load the stored string is decoded. It is reused only if it decodes, was written by our `cmpId`, and uses policy version 5. Otherwise it is cleared and the banner shows again. Status comes from the string: any consent means accepted, none means rejected.
- **__tcfapi states:** `cmpuishown` while the banner is up (`update('', true)`), `useractioncomplete` after a choice, and `tcloaded` on a later visit. With `gdprApplies: false`, `update(null)` runs and the decision counts as made.
- **Fetch timing:** the GVL is fetched from our own origin **only when the reader clicks**, so it is never an ad request and never happens on page load (E2E-checked).
- **UI:** `ConsentBanner` is fixed to the bottom of the viewport, with equal-weight Accept all and Reject all buttons. It renders only after `init()` has checked storage, so returning readers never see it flash. The footer's **Privacy settings** button calls `reset()` and reloads, so no ad that is already loaded keeps the old consent.

**Why:**
- The official GVL host is not meant for direct cross-origin page fetches, and the library refuses it as `baseUrl`. CMPs host their own copy, and a committed snapshot is the simplest version of that.
- A hard-coded TC string would go stale and could not express "reject".
- A server proxy route adds moving parts for no demo value.

**Cost:** adding a bidder means adding its GVL id to `vendors.json` and running `npm run gvl:update`. A unit test checks that the snapshot's vendors match `vendors.json`. `gdprApplies` comes from site config, and every site must share one consent config (one CMP per origin, also tested). It is `true` in the demo, so every reader goes through the full TCF path.

## 11. Known limitations

1. **No Prebid line items on Google's test network.** `/6355419/Travel/...` has no line items keyed on `hb_pb`, so GPT serves Google's own test creative even when AppNexus or a mocked bid wins. The demo still proves the integration in three ways:
   - The debug panel shows each auction (bidders, CPM, timings, timeouts, winner) and the exact `hb_pb`/`hb_bidder`/`hb_adid` set on the GPT slot **before** `refresh()`.
   - An E2E test intercepts `securepubads.g.doubleclick.net/gampad/ads` and asserts that the slot targeting param (`prev_scp`) contains `hb_bidder=…&hb_pb=…` and that the page targeting param (`cust_params`) contains `site=…&section=…`.
   - Event ordering is asserted: `auction:end` → `targeting:set` → `slot:requested`.

   In production, Prebid line items plus the Prebid Universal Creative would render the `hb_adid` creative. Nothing in this codebase would change.
2. **Unregistered CMP ID.** A real CMP needs an IAB-registered `cmpId`, and the demo uses `4095`: the largest id a TC string can hold (12 bits), well above the registered range. The CMP API rejects ids below 2. **Spike (M5):** GPT on `/6355419/Travel/Europe/France/Paris` sent `gdpr=1&gdpr_consent=<our string>` and filled a 300x250 for accepted, rejected and `gdprApplies: false` alike. So the test network does not reject the unregistered id. Production EEA traffic may validate it more strictly, and a real deployment needs a registered CMP. The fallback stays `consent.gdprApplies: false`, and E2E asserts on requests, not on fill.
3. **AppNexus test placement `13144370` is not always reliable.** `?adsmock=1` injects bids through Prebid's `debugging` module, and the panel labels them **MOCKED**. No E2E assertion depends on a live bid: tests that check bids mock them or stub the AppNexus endpoint.
4. **Bids are never rendered by Prebid,** so they are never marked as used. Every refresh runs a fresh auction anyway.
5. **Breakpoint is resolved when a slot is defined.** After a resize, GPT size mapping still applies on refresh, and Prebid sizes are recomputed per auction. A slot that becomes eligible only after resizing (the rail, mobile → desktop) waits until the next navigation.
6. **SRA batches only the slots requested together.** Lazy slots go as their own requests.
7. **Test-network fill.** A probe (M7) of `/6355419/Travel/...` gave the following fill. `Travel` and `Travel/Americas` filled nothing. `Travel/Europe` filled 728x90 and 300x250. `Travel/Europe/France` filled 728x90, 320x50 and 300x250. `Travel/Europe/France/Paris` filled 728x90 and 300x250. `Travel/Asia` filled 728x90 only. **No unit filled 300x600**, so the half-page slot always serves its 300x250 size inside a 600px reservation. Ad unit paths in `config/sites.ts` were chosen from this, and the top leaderboard uses `Travel/Europe/France`, the only unit that fills the 320x50 mobile size. Fixed-height containers keep CLS at 0 regardless of creative size or no-fill.
8. **E2E needs the real internet** for `gpt.js` and GAM, and ad blockers break the demo. Consent-gating assertions use request interception, so they are deterministic.
9. **There are only two modes.** A custom wrapper would be one more `HeaderBidder` implementation (`providers/<wrapper>/`) plus a `SiteMode` value. Core and features stay unchanged.
10. **One consent decision per origin,** shared by both demo publications. A real network has one CMP state per domain.

## 12. Decisions & trade-offs

| Decision | Why | Trade-off |
|----------|-----|-----------|
| Vendors behind 3 small interfaces; mode resolved once in `runtime.ts` by passing `headerBidder` or `null` | Core is identical for every site type; fakes make AdManager unit-testable | Vendor-specific extras (e.g. GPT `slotOnload`) must be mapped into `RenderInfo` or dropped |
| Prebid returns targeting; **core** pushes it to GPT via `setSlotTargeting` (not `pbjs.setTargetingForGPTAsync`) | Prebid provider never touches `googletag`; the same path works for any bidder/ad server pair | Re-implements a small slice of Prebid's GPT glue; `gptPreAuction` still used for GPID |
| One AdManager **per page view**, vendors loaded **once per session** | Route changes become "destroy old manager, create new one", with no shared mutable slot state | Slightly more setup per navigation (negligible) |
| Div ids built from data: `ad-<site>-<page>-<slot>` (not `useId()`) | Activity keeps old routes in the DOM, so ids must never collide. `useId()` depends on tree position, so two articles with the same structure would get the same id. Each URL is mounted at most once, so site + page + slot is unique, and readable in DevTools | A slot placed twice on one page would need an extra suffix (no current page does this) |
| Fixed `height` (not `min-height`) per breakpoint in server CSS | CLS = 0 by construction, before JS; no collapse on no-fill | Smaller creatives leave whitespace; no-fill shows an empty labelled box |
| Same-origin GVL snapshot with only our partners' vendors + `@iabtechlabtcf/core` encoding | Valid v2.2 strings with no backend; a 45 KB fetch on click instead of 957 KB; matches what the banner discloses; deterministic tests | Refreshed by hand; a new bidder needs its GVL id added; unregistered CMP ID (see limitations) |
| Composition root at `src/ads/runtime.ts` (not `core/`) | It must import the concrete providers, which core may not | One more top-level file in `src/ads` |
| Reject → limited ads, signalled only through the TC string (no `setPrivacySettings`), plus Prebid `tcfControl` enforcement | Google's documented behaviour with a TCF CMP; observable, because GPT switches to the cookieless `pagead2.googlesyndication.com` host; shows bids blocked by TCF in the panel | Fill on reject depends on Google's limited-ads eligibility; the `limitedAds` flag in `AdServer.load` exists for ad servers that need it, and GPT ignores it |
| `AdProvider` collects registrations in a `SlotRegistry` before the manager exists | Child effects run before parent effects, and dev mode mounts twice; the registry makes both orders safe | One small class in the React layer |
| Mock bids only via `?adsmock=1` | Real test bids attempted by default; deterministic E2E on demand; explicitly labelled | Two code paths to describe in the panel (real vs mocked) |
| Viewability via our own IntersectionObserver instead of GPT `impressionViewable` | Vendor-agnostic, testable with a fake observer, same rule for any ad server | Our measurement can differ slightly from Google's viewability numbers |
| Hand-written config validation (no zod) | Small surface, no dependency, clear error messages | More code than a schema library if config grows a lot |
| Typed event bus with replay buffer as the only debug channel | Debug panel is fully decoupled; opening it late still shows history | Every observable fact must be emitted explicitly |
| `ensureStatic = 'navigation'` on `app/[site]/layout.tsx`; every site and slug listed in `generateStaticParams` | Pages are fully static, and the build fails if one starts reading request-time data. Unknown slugs get a real 404 (without it, Cache Components streams a 200 App Shell first) | Content changes need a rebuild, which is fine for mock content |
| `instant = false` on `app/[site]/page.tsx` and `app/[site]/[slug]/page.tsx` | Both pages read `params` directly to look up content, which Next's dev-time instant-navigation validation reports as "encountered URL data during prerendering or a navigation". `instant = false` opts these pages out of that validation only, and is compatible with `ensureStatic`, which still requires static output | Navigation into these pages isn't checked for an instant UI. The pages are fully static, so there is nothing to block on |
| Architecture rule enforced by ESLint (`no-restricted-imports`, `-globals`, `-properties`) | A broken rule fails `npm run lint` and CI, not a code review | The rule lists paths and globals by name, so a new vendor package must be added to it |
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
  - debug panel rendering from bus events;
  - Prebid provider logic against a fake `pbjs`, plus **the real pinned Prebid with mocked bids**: price buckets, floor rejection, TCF blocking.
- **Playwright (E2E, Chromium desktop + mobile projects):**
  - **No ad-network requests before consent** (doubleclick, googlesyndication, adnxs, and Prebid chunks after the banner is shown);
  - slots render iframes after Accept;
  - the gampad request carries `hb_*` and page KVs (`?adsmock=1`);
  - Reject blocks every bid request, mocked or real, and GPT still requests limited ads (AppNexus is stubbed);
  - route change destroys and re-creates slots;
  - a lazy slot sends no bid or ad request until it is near: bids at the fetch margin, the ad request at the render margin;
  - a slot in view refreshes after 30 s with a new auction, and one out of view does not;
  - **CLS = 0** on front pages and articles of both sites, from a layout-shift PerformanceObserver while scrolling: before a consent choice, and after Accept once every visible slot has its ad;
  - `?adsdebug=1` shows consent, mocked and blocked bids, targeting and LCP/CLS/INP, follows navigation and adds no CLS.

## 14. Milestones

Each milestone ends with lint, typecheck and tests passing, then one commit on `feat/adstack-lab`.

| # | Milestone | Proves / tests |
|---|-----------|----------------|
| M0 | `CLAUDE.md` + this document | docs only |
| M1 | Tooling: pin `@iabtechlabtcf/cmpapi` exactly; `vitest.config.mts`, `playwright.config.ts` (webServer = build + start); scripts `test`, `test:e2e`, `typecheck`; `.github/workflows/ci.yml` | sample test passes; CI green |
| M2 | Content + routes: `src/content`, `/`, `/[site]`, `/[site]/[slug]` (`generateStaticParams`, `notFound`), Elections section | E2E smoke: routes render |
| M3 | Ad config + `types.ts` + `validate.ts` | invalid configs rejected (refresh < 30 s, fetch < render, unknown slot, missing adUnitPath, prebid block required for `prebid+gpt`) |
| M4 | `events.ts`, `features/breakpoints.ts`, `features/targeting.ts`, `AdSlot` reserved containers + CSS | bus typing/history, KV building + elections rule, reserved heights, CSS ↔ config breakpoints; E2E CLS = 0 with empty slots |
| M5 | `consent/iab-tcf` + GVL snapshot + `ConsentBanner` | encode → decode round-trip, persistence; E2E `__tcfapi('getTCData')` returns a tcString after click; CMP-ID spike |
| M6 | `AdManager` + `batching.ts` + `testing/fakes.ts` | consent gate, ordering, gpt-only path, destroy/late-result handling |
| M7 | GPT provider + vendors in `runtime.ts` + `AdProvider`; Pitchside end to end; route change | E2E: no ad requests before consent; slots render; route change re-creates slots, no duplicate ids |
| M8 | Prebid provider (dynamic import, modules, granularity, floor, timeout, `tcfControl`) + `?adsmock=1` | E2E on Daily Ledger: gampad carries `hb_bidder`/`hb_pb`; reject → limited ads + bids blocked by TCF |
| M9 | `features/lazy-load.ts` wired | fake-IO unit tests; E2E: below-fold requested only after scroll |
| M10 | `features/refresh.ts` wired | fake-clock unit tests for every rule; E2E with the real 30 s minimum, moving the browser clock forward (Playwright `page.clock`) |
| M11 | `AdDebugPanel` + `useWebVitals` | RTL test from bus events; E2E `?adsdebug=1` shows consent, bids, targeting, LCP/CLS/INP |
| M12 | Polish: README, CLS E2E on both sites × desktop/mobile, doc updates | full suite green |
