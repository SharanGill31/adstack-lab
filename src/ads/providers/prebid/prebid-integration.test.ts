/**
 * Runs the real Prebid build with mocked bids, so the rules we only configure
 * (price buckets, floor, TCF enforcement) are checked against the pinned version.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSiteConfig } from "../../config";
import type { AuctionSlot, ConsentState, SiteConfig } from "../../core/types";
import { DEBUG_SESSION_KEY } from "./load-prebid";
import type { PrebidHeaderBidder } from "./prebid-header-bidder";

const ledger = getSiteConfig("daily-ledger")!;
const XANDR = 32;
const slots: AuctionSlot[] = [
  { divId: "ad-top", slotId: "top-leaderboard", adUnitPath: "/1/a", sizes: [[728, 90]] },
  { divId: "ad-mpu", slotId: "rail-mpu", adUnitPath: "/1/b", sizes: [[300, 250]] },
];

function stubCmp(allowed: boolean) {
  const all = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [i + 1, allowed]));
  const tcData = {
    gdprApplies: true,
    tcString: "CStub",
    eventStatus: "useractioncomplete",
    listenerId: 1,
    purpose: { consents: all, legitimateInterests: all },
    vendor: { consents: { [XANDR]: allowed }, legitimateInterests: { [XANDR]: allowed } },
  };
  vi.stubGlobal("__tcfapi", (_cmd: string, _v: number, cb: (d: unknown, ok: boolean) => void) => cb(tcData, true));
}

async function run(opts: { allowed: boolean; floorUsd?: number }) {
  stubCmp(opts.allowed);
  const { PrebidHeaderBidder } = await import("./prebid-header-bidder");
  const bidder: PrebidHeaderBidder = new PrebidHeaderBidder();
  const site: SiteConfig = { ...ledger, prebid: { ...ledger.prebid!, floorUsd: opts.floorUsd ?? ledger.prebid!.floorUsd } };
  const consent: ConsentState = { status: opts.allowed ? "accepted" : "rejected", gdprApplies: true };
  await bidder.load({ consent, site, mockBids: true });
  return bidder.requestBids(slots, { timeoutMs: 1_000 });
}

describe("real Prebid with mocked bids", () => {
  const network = vi.fn(() => Promise.reject(new Error("no network in unit tests")));

  beforeEach(() => {
    vi.resetModules(); // a fresh Prebid per test: its config and consent are module state
    Reflect.deleteProperty(window, "pbjs");
    network.mockClear();
    vi.stubGlobal("fetch", network);
  });
  afterEach(() => void vi.unstubAllGlobals());

  it("rounds bids down to the custom price buckets", async () => {
    const { bySlot } = await run({ allowed: true });
    expect(bySlot["ad-top"].targeting).toMatchObject({ hb_pb: "2.35", hb_bidder: "appnexus", hb_size: "728x90" });
    expect(bySlot["ad-mpu"].targeting).toMatchObject({ hb_pb: "1.20", hb_size: "300x250" });
    expect(bySlot["ad-top"].winner).toMatchObject({ status: "bid", cpm: 2.37, mocked: true });
    expect(network).not.toHaveBeenCalled();
  }, 30_000);

  it("rejects bids under the floor", async () => {
    const { bySlot } = await run({ allowed: true, floorUsd: 2 });
    expect(bySlot["ad-top"].winner).toMatchObject({ cpm: 2.37 });
    expect(bySlot["ad-mpu"]).toMatchObject({ targeting: {}, bids: [{ status: "rejected-floor", cpm: 1.23 }] });
    expect(bySlot["ad-mpu"].winner).toBeUndefined();
  }, 30_000);

  it("blocks every bidder, mocked ones included, without TCF consent", async () => {
    const { bySlot } = await run({ allowed: false });
    for (const { divId } of slots) {
      expect(bySlot[divId]).toMatchObject({ targeting: {}, bids: [{ status: "blocked-consent" }] });
      expect(bySlot[divId].winner).toBeUndefined();
    }
    expect(network).not.toHaveBeenCalled();
  }, 30_000);

  it("forgets a saved mock session before Prebid can restore it", async () => {
    sessionStorage.setItem(DEBUG_SESSION_KEY, JSON.stringify({ enabled: true, intercept: [] }));
    const { loadPrebid } = await import("./load-prebid");
    await loadPrebid({ mockBids: false });
    expect(sessionStorage.getItem(DEBUG_SESSION_KEY)).toBeNull();
  }, 30_000);
});
