import type {
  AuctionResult,
  AuctionSlot,
  BidInfo,
  BidStatus,
  ConsentState,
  HeaderBidder,
  KeyValues,
  PrebidSiteConfig,
  SiteConfig,
  SlotAuctionResult,
} from "../../core/types";
import { loadPrebid, type Prebid } from "./load-prebid";
import { mockBidsConfig } from "./mock-bids";

/** The reader has already decided when Prebid loads, so the CMP answers at once. */
const CMP_TIMEOUT_MS = 500;

/** Added to the bidder timeout before we stop waiting for Prebid itself. */
export const FAILSAFE_MARGIN_MS = 1_000;

const FLOOR_NOT_MET = "Bid does not meet price floor";

/** The fields we read from Prebid's bid objects (requests, responses and rejections). */
interface PrebidBid {
  adUnitCode: string;
  bidder: string;
  adId?: string;
  cpm?: number;
  currency?: string;
  width?: number;
  height?: number;
  timeToRespond?: number;
  rejectionReason?: string;
}

/** One auction as Prebid reports it. `ended` stays false if it was cancelled or never finished. */
interface AuctionRecord {
  ended: boolean;
  received: PrebidBid[];
  rejected: PrebidBid[];
  late: PrebidBid[];
}

export interface PrebidHeaderBidderOptions {
  /** Loads Prebid and its modules. Replaced in unit tests. */
  load?: (opts: { mockBids: boolean }) => Promise<Prebid>;
}

/**
 * HeaderBidder backed by Prebid.js. It only returns targeting: core sends it to
 * the ad server. Consent is enforced by tcfControl from the TC string, the same
 * signal GPT reads, so after "Reject all" no bidder is contacted.
 */
export class PrebidHeaderBidder implements HeaderBidder {
  readonly name = "prebid";
  private loading: Promise<Prebid> | undefined;
  private active: { pbjs: Prebid; siteId: string; settings: PrebidSiteConfig } | undefined;
  private mockBids = false;
  private auctionCount = 0;
  private readonly auctions = new Map<string, AuctionRecord>();
  /** Bidders tcfControl has blocked. Changing consent reloads the page, so this only grows. */
  private readonly blockedBidders = new Set<string>();
  private readonly loadPrebid: (opts: { mockBids: boolean }) => Promise<Prebid>;

  constructor(options: PrebidHeaderBidderOptions = {}) {
    this.loadPrebid = options.load ?? loadPrebid;
  }

  /** Loads Prebid once per session. Moving to another Prebid site only applies that site's settings. */
  async load({ site, mockBids }: { consent: ConsentState; site: SiteConfig; mockBids: boolean }): Promise<void> {
    if (!site.prebid) throw new Error(`site "${site.id}" has no prebid config`);
    this.loading ??= this.init(site, mockBids);
    const pbjs = await this.loading;
    if (this.active?.siteId === site.id) return;
    pbjs.setConfig(siteSettings(site.prebid));
    this.active = { pbjs, siteId: site.id, settings: site.prebid };
  }

  async requestBids(slots: AuctionSlot[], { timeoutMs }: { timeoutMs: number }): Promise<AuctionResult> {
    const auctionId = `prebid-${++this.auctionCount}`;
    const startedAt = performance.now();
    const record: AuctionRecord = { ended: false, received: [], rejected: [], late: [] };
    const adUnits = this.active ? buildAdUnits(slots, this.active.settings) : [];

    let timedOut = false;
    if (this.active && adUnits.length > 0) {
      this.auctions.set(auctionId, record);
      timedOut = await runAuction(this.active.pbjs, { auctionId, adUnits, timeout: timeoutMs });
      this.auctions.delete(auctionId);
    }

    const bySlot: Record<string, SlotAuctionResult> = {};
    for (const { divId } of slots) {
      const bidders = adUnits.find((unit) => unit.code === divId)?.bids.map((bid) => bid.bidder) ?? [];
      bySlot[divId] = this.slotResult(divId, bidders, record, timedOut);
    }
    return { auctionId, durationMs: Math.round(performance.now() - startedAt), timedOut, bySlot };
  }

  /** Ad units are passed per auction and never registered with Prebid, so nothing is left to remove. */
  removeSlots(): void {}

  private async init(site: SiteConfig, mockBids: boolean): Promise<Prebid> {
    const pbjs = await this.loadPrebid({ mockBids });
    this.mockBids = mockBids;
    pbjs.processQueue();
    this.listen(pbjs);
    pbjs.setConfig({
      // Core owns slot targeting, so Prebid must not write to GPT slots itself.
      targetingControls: { presetGPTTargeting: false },
      enableSendAllBids: false,
      consentManagement: {
        gdpr: {
          cmpApi: "iab",
          timeout: CMP_TIMEOUT_MS,
          // If the CMP does not answer, Prebid's default is "GDPR does not apply". Block instead.
          defaultGdprScope: site.consent.gdprApplies,
          rules: (["storage", "basicAds", "personalizedAds", "measurement"] as const).map((purpose) => ({
            purpose,
            enforcePurpose: true,
            enforceVendor: true,
          })),
        },
      },
      ...(mockBids ? { debugging: mockBidsConfig } : {}),
    });
    return pbjs;
  }

  private listen(pbjs: Prebid): void {
    // Prebid types neither the TCF event nor every bid field we read.
    const on = pbjs.onEvent as unknown as <T>(event: string, handler: (payload: T) => void) => void;
    on<Array<PrebidBid & { auctionId: string }>>("bidTimeout", (bids) => {
      for (const bid of bids) this.auctions.get(bid.auctionId)?.late.push(bid);
    });
    on<{ auctionId: string; bidsReceived: PrebidBid[]; bidsRejected: PrebidBid[] }>("auctionEnd", (auction) => {
      const record = this.auctions.get(auction.auctionId);
      if (!record) return;
      record.ended = true;
      record.received = auction.bidsReceived;
      record.rejected = auction.bidsRejected;
    });
    on<{ biddersBlocked: string[] }>("tcf2Enforcement", ({ biddersBlocked }) => {
      for (const bidder of biddersBlocked) this.blockedBidders.add(bidder);
    });
  }

  private slotResult(divId: string, bidders: string[], record: AuctionRecord, timedOut: boolean): SlotAuctionResult {
    const find = (bids: PrebidBid[], bidder: string) => bids.find((b) => b.adUnitCode === divId && b.bidder === bidder);
    // Without a finished auction, Prebid would return the previous auction's targeting for this div.
    const targeting = record.ended ? this.readTargeting(divId) : {};

    let winner: BidInfo | undefined;
    const bids = bidders.map((bidder) => {
      const received = find(record.received, bidder);
      const rejected = find(record.rejected, bidder);
      let status: BidStatus = "no-bid";
      if (received) status = "bid";
      else if (rejected?.rejectionReason === FLOOR_NOT_MET) status = "rejected-floor";
      else if (this.blockedBidders.has(bidder)) status = "blocked-consent";
      else if (find(record.late, bidder) || (timedOut && !record.ended)) status = "timeout";

      const info = bidInfo(bidder, status, received ?? rejected, this.mockBids);
      if (received?.adId && received.adId === targeting.hb_adid) winner = info;
      return info;
    });
    return { bids, ...(winner ? { winner } : {}), targeting };
  }

  private readTargeting(divId: string): KeyValues {
    const targeting = this.active?.pbjs.getAdserverTargetingForAdUnitCode(divId) ?? {};
    return Object.fromEntries(Object.entries(targeting).map(([key, value]) => [key, String(value)]));
  }
}

/** Per-site settings: bidder timeout, price buckets and floor. */
function siteSettings({ timeoutMs, priceGranularity, floorUsd }: PrebidSiteConfig) {
  return {
    bidderTimeout: timeoutMs,
    priceGranularity: "custom" as const,
    customPriceBucket: { buckets: priceGranularity.map((bucket) => ({ ...bucket })) },
    floors: {
      enforcement: { enforceJS: true },
      data: { currency: "USD" as const, schema: { fields: ["mediaType" as const] }, values: { "*": floorUsd } },
    },
  };
}

/** One ad unit per slot that has at least one bidder. Rebuilt per auction: Prebid mutates them. */
function buildAdUnits(slots: AuctionSlot[], { bidders }: PrebidSiteConfig) {
  return slots
    .map(({ divId, slotId, sizes }) => ({
      code: divId,
      mediaTypes: { banner: { sizes: sizes.map(([w, h]): [number, number] => [w, h]) } },
      bids: bidders
        .filter((ref) => !ref.slots || ref.slots.includes(slotId))
        .map((ref) => ({ bidder: ref.bidder, params: { ...ref.params } })),
    }))
    .filter((unit) => unit.bids.length > 0);
}

/** Resolves to whether the auction timed out. Never rejects, and never waits past the failsafe. */
function runAuction(
  pbjs: Prebid,
  auction: { auctionId: string; adUnits: ReturnType<typeof buildAdUnits>; timeout: number },
): Promise<boolean> {
  return new Promise((resolve) => {
    const failsafe = setTimeout(() => resolve(true), auction.timeout + FAILSAFE_MARGIN_MS);
    const finish = (timedOut: boolean) => {
      clearTimeout(failsafe);
      resolve(timedOut);
    };
    try {
      void pbjs.requestBids({ ...auction, bidsBackHandler: (_bids, timedOut) => finish(!!timedOut) });
    } catch (error) {
      console.error("[ads] prebid: requestBids failed", error);
      finish(false);
    }
  });
}

function bidInfo(bidder: string, status: BidStatus, bid: PrebidBid | undefined, mocked: boolean): BidInfo {
  return {
    bidder,
    status,
    mocked,
    cpm: bid?.cpm ?? 0,
    currency: bid?.currency ?? "USD",
    ...(bid?.width && bid.height ? { size: [bid.width, bid.height] as const } : {}),
    ...(bid?.timeToRespond === undefined ? {} : { timeToRespondMs: bid.timeToRespond }),
  };
}
