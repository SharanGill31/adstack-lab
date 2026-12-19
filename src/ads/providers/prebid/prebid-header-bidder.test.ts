import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSiteConfig } from "../../config";
import type { AuctionSlot, ConsentState, SiteConfig } from "../../core/types";
import type { Prebid } from "./load-prebid";
import { FAILSAFE_MARGIN_MS, PrebidHeaderBidder } from "./prebid-header-bidder";

const ledger = getSiteConfig("daily-ledger")!;
const consent: ConsentState = { status: "accepted", gdprApplies: true, tcString: "C" };
const top: AuctionSlot = { divId: "ad-top", slotId: "top-leaderboard", adUnitPath: "/1/a", sizes: [[728, 90]] };
const rail: AuctionSlot = { divId: "ad-rail", slotId: "rail-mpu", adUnitPath: "/1/b", sizes: [[300, 250]] };

interface Request {
  auctionId: string;
  timeout: number;
  adUnits: Array<{ code: string; mediaTypes: unknown; bids: Array<{ bidder: string; params: unknown }> }>;
  bidsBackHandler: (bids?: unknown, timedOut?: boolean, auctionId?: string) => void;
}

/** pbjs double: records config and requests; the test plays Prebid's side of the auction. */
function fakePrebid() {
  const config: Record<string, unknown> = {};
  const requests: Request[] = [];
  const handlers: Record<string, (payload: unknown) => void> = {};
  const targeting: Record<string, Record<string, string>> = {};
  const pbjs = {
    processQueue: vi.fn(),
    setConfig: vi.fn((c: Record<string, unknown>) => void Object.assign(config, c)),
    onEvent: (name: string, handler: (payload: unknown) => void) => (handlers[name] = handler),
    requestBids: vi.fn((r: Request) => void requests.push(r)),
    getAdserverTargetingForAdUnitCode: (code: string) => targeting[code],
  };
  const load = vi.fn(async () => pbjs as unknown as Prebid);
  const end = (request: Request, result: { received?: object[]; rejected?: object[]; timedOut?: boolean } = {}) => {
    const { auctionId } = request;
    handlers.auctionEnd({ auctionId, bidsReceived: result.received ?? [], bidsRejected: result.rejected ?? [] });
    request.bidsBackHandler({}, result.timedOut ?? false, auctionId);
  };
  return { config, requests, handlers, targeting, pbjs, load, end };
}

async function setup(site: SiteConfig = ledger, mockBids = false) {
  const prebid = fakePrebid();
  const bidder = new PrebidHeaderBidder({ load: prebid.load });
  await bidder.load({ consent, site, mockBids });
  return { ...prebid, bidder };
}

describe("PrebidHeaderBidder.load", () => {
  it("applies the site's timeout, price buckets and floor", async () => {
    const { config } = await setup();
    expect(config.bidderTimeout).toBe(ledger.prebid!.timeoutMs);
    expect(config.priceGranularity).toBe("custom");
    expect(config.customPriceBucket).toEqual({ buckets: ledger.prebid!.priceGranularity });
    expect(config.floors).toMatchObject({ data: { currency: "USD", values: { "*": ledger.prebid!.floorUsd } } });
  });

  it("enforces TCF, and assumes GDPR applies if the CMP does not answer", async () => {
    const { config } = await setup();
    const { gdpr } = config.consentManagement as { gdpr: { defaultGdprScope: boolean; rules: object[] } };
    expect(gdpr.defaultGdprScope).toBe(true);
    expect(gdpr.rules).toContainEqual({ purpose: "basicAds", enforcePurpose: true, enforceVendor: true });
  });

  it("never lets Prebid write GPT targeting itself", async () => {
    const { config } = await setup();
    expect(config.targetingControls).toEqual({ presetGPTTargeting: false });
  });

  it("enables the debugging module only for mocked bids", async () => {
    expect((await setup()).config).not.toHaveProperty("debugging");
    const mocked = await setup(ledger, true);
    expect(mocked.load).toHaveBeenCalledWith({ mockBids: true });
    expect(mocked.config.debugging).toMatchObject({ enabled: true });
  });

  it("loads once, and re-applies settings only when the site changes", async () => {
    const { bidder, load, config, pbjs } = await setup();
    const calls = pbjs.setConfig.mock.calls.length;
    await bidder.load({ consent, site: ledger, mockBids: false });
    expect(pbjs.setConfig).toHaveBeenCalledTimes(calls);

    const other: SiteConfig = { ...ledger, id: "other", prebid: { ...ledger.prebid!, timeoutMs: 700 } };
    await bidder.load({ consent, site: other, mockBids: false });
    expect(load).toHaveBeenCalledTimes(1);
    expect(config.bidderTimeout).toBe(700);
  });

  it("rejects when the site has no prebid block or Prebid cannot load", async () => {
    const bidder = new PrebidHeaderBidder({ load: () => Promise.reject(new Error("blocked")) });
    await expect(bidder.load({ consent, site: { ...ledger, prebid: undefined }, mockBids: false })).rejects.toThrow("no prebid");
    await expect(bidder.load({ consent, site: ledger, mockBids: false })).rejects.toThrow("blocked");
  });
});

describe("PrebidHeaderBidder.requestBids", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("builds one ad unit per slot from config", async () => {
    const { bidder, requests, end } = await setup();
    const pending = bidder.requestBids([top, rail], { timeoutMs: 800 });
    expect(requests[0].timeout).toBe(800);
    expect(requests[0].adUnits).toEqual([
      { code: "ad-top", mediaTypes: { banner: { sizes: [[728, 90]] } }, bids: ledger.prebid!.bidders },
      { code: "ad-rail", mediaTypes: { banner: { sizes: [[300, 250]] } }, bids: ledger.prebid!.bidders },
    ]);
    end(requests[0]);
    await pending;
  });

  it("skips slots no bidder is configured for, without starting an empty auction", async () => {
    const bidders = [{ ...ledger.prebid!.bidders[0], slots: ["rail-mpu"] }];
    const { bidder, requests, end } = await setup({ ...ledger, prebid: { ...ledger.prebid!, bidders } });
    const onlyTop = await bidder.requestBids([top], { timeoutMs: 800 });
    expect(requests).toHaveLength(0);
    expect(onlyTop.bySlot["ad-top"]).toEqual({ bids: [], targeting: {} });

    const both = bidder.requestBids([top, rail], { timeoutMs: 800 });
    expect(requests[0].adUnits.map((u) => u.code)).toEqual(["ad-rail"]);
    end(requests[0]);
    await both;
  });

  it("reports the winner with its targeting, and floor-rejected bids without", async () => {
    const { bidder, requests, targeting, end } = await setup();
    targeting["ad-top"] = { hb_pb: "2.35", hb_bidder: "appnexus", hb_adid: "a1" };
    const pending = bidder.requestBids([top, rail], { timeoutMs: 800 });
    const base = { bidder: "appnexus", currency: "USD", timeToRespond: 90 };
    end(requests[0], {
      received: [{ ...base, adUnitCode: "ad-top", adId: "a1", cpm: 2.37, width: 728, height: 90 }],
      rejected: [{ ...base, adUnitCode: "ad-rail", cpm: 0.05, rejectionReason: "Bid does not meet price floor" }],
    });
    const { bySlot, timedOut } = await pending;
    expect(timedOut).toBe(false);
    expect(bySlot["ad-top"].targeting).toEqual(targeting["ad-top"]);
    expect(bySlot["ad-top"].winner).toEqual({
      bidder: "appnexus", status: "bid", cpm: 2.37, currency: "USD", size: [728, 90], timeToRespondMs: 90, mocked: false,
    });
    expect(bySlot["ad-rail"].winner).toBeUndefined();
    expect(bySlot["ad-rail"].bids[0]).toMatchObject({ status: "rejected-floor", cpm: 0.05 });
  });

  it("labels late, blocked and silent bidders", async () => {
    const { bidder, requests, handlers, end } = await setup();
    const late = bidder.requestBids([top, rail], { timeoutMs: 800 });
    handlers.bidTimeout([{ auctionId: requests[0].auctionId, adUnitCode: "ad-top", bidder: "appnexus" }]);
    end(requests[0], { timedOut: true });
    const result = await late;
    expect(result.timedOut).toBe(true);
    expect(result.bySlot["ad-top"].bids[0].status).toBe("timeout");
    expect(result.bySlot["ad-rail"].bids[0].status).toBe("no-bid");

    const blocked = bidder.requestBids([top], { timeoutMs: 800 });
    handlers.tcf2Enforcement({ biddersBlocked: ["appnexus"] });
    end(requests[1]);
    expect((await blocked).bySlot["ad-top"].bids[0].status).toBe("blocked-consent");
  });

  it("ignores the previous auction's targeting when Prebid cancels an auction", async () => {
    const { bidder, requests, targeting } = await setup();
    targeting["ad-top"] = { hb_pb: "9.00" };
    const pending = bidder.requestBids([top], { timeoutMs: 800 });
    requests[0].bidsBackHandler();
    expect((await pending).bySlot["ad-top"].targeting).toEqual({});
  });

  it("gives up after the failsafe if Prebid never calls back", async () => {
    const { bidder } = await setup();
    const pending = bidder.requestBids([top], { timeoutMs: 800 });
    await vi.advanceTimersByTimeAsync(800 + FAILSAFE_MARGIN_MS);
    const result = await pending;
    expect(result.timedOut).toBe(true);
    expect(result.bySlot["ad-top"]).toMatchObject({ targeting: {}, bids: [{ status: "timeout" }] });
  });

  it("resolves even if Prebid throws or never loaded", async () => {
    const { bidder, pbjs } = await setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    pbjs.requestBids.mockImplementation(() => { throw new Error("boom"); });
    expect((await bidder.requestBids([top], { timeoutMs: 800 })).bySlot["ad-top"].targeting).toEqual({});
    const unloaded = new PrebidHeaderBidder({ load: fakePrebid().load });
    expect((await unloaded.requestBids([top], { timeoutMs: 800 })).bySlot["ad-top"]).toEqual({ bids: [], targeting: {} });
  });
});
