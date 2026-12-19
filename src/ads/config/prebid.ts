import type { PriceBucket } from "../core/types";

/** Bidder timeout shared by the demo sites. */
export const DEFAULT_BIDDER_TIMEOUT_MS = 1_000;

/** Custom granularity: fine at low CPMs, coarser as they rise; capped at $20. */
export const priceGranularity: PriceBucket[] = [
  { max: 5, increment: 0.05, precision: 2 },
  { max: 10, increment: 0.1, precision: 2 },
  { max: 20, increment: 0.5, precision: 2 },
];

/** Bids below this CPM (USD) are rejected by the floors module. */
export const DEFAULT_FLOOR_USD = 0.1;
