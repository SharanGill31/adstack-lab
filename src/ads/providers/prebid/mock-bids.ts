import type { Size } from "../../core/types";

/**
 * Mocked CPMs by creative size (?adsmock=1). Deliberately off-increment, so the
 * price buckets have something to round: 2.37 → hb_pb 2.35, 7.77 → 7.70.
 */
export const MOCK_CPM_BY_SIZE: Record<string, number> = {
  "320x50": 1.07,
  "300x250": 1.23,
  "728x90": 2.37,
  "300x600": 7.77,
};
const DEFAULT_MOCK_CPM = 0.52;

/** Simulated bidder latency. */
const MOCK_DELAY_MS = 50;

interface InterceptedBid {
  mediaTypes?: { banner?: { sizes?: unknown } };
}

function mockBid(bid: InterceptedBid) {
  const sizes = bid.mediaTypes?.banner?.sizes as Size[] | undefined;
  const [width, height] = sizes?.[0] ?? [300, 250];
  return {
    cpm: MOCK_CPM_BY_SIZE[`${width}x${height}`] ?? DEFAULT_MOCK_CPM,
    currency: "USD", // the module defaults to EUR, which the USD floor could not be compared with
    width,
    height,
    creativeId: "adstack-mock",
    netRevenue: true,
    ttl: 300,
    ad: `<div style="width:${width}px;height:${height}px">MOCKED ${width}x${height}</div>`,
  };
}

/**
 * Config for Prebid's debugging module. Every bid request is intercepted, so in
 * mock mode no bidder is contacted. Interception happens after tcfControl, so
 * bidders without consent stay blocked here too.
 */
export const mockBidsConfig = {
  enabled: true,
  intercept: [{ when: () => true, then: mockBid, options: { delay: MOCK_DELAY_MS, suppressWarnings: true } }],
};
