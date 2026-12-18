import type { RefreshConfig, SlotConfig } from "../core/types";

const standardRefresh: RefreshConfig = {
  minIntervalMs: 30_000,
  maxRefreshes: 5,
  viewThreshold: 0.5,
  viewDurationMs: 1_000,
};

/** The slot catalogue. Sites pick from these by id. */
export const slots: SlotConfig[] = [
  {
    id: "top-leaderboard",
    sizes: { mobile: [[320, 50]], tablet: [[728, 90]], desktop: [[728, 90]] },
    lazy: false,
    refresh: false,
    targeting: { pos: "top" },
  },
  {
    id: "rail-mpu",
    sizes: { desktop: [[300, 250]] },
    lazy: false,
    refresh: false,
    targeting: { pos: "rail1" },
  },
  {
    id: "rail-halfpage",
    sizes: { desktop: [[300, 600], [300, 250]] },
    lazy: false,
    refresh: standardRefresh,
    targeting: { pos: "rail2" },
  },
  {
    id: "in-article",
    sizes: { mobile: [[300, 250]], tablet: [[300, 250]], desktop: [[300, 250]] },
    lazy: { fetchMarginPct: 100, renderMarginPct: 25 },
    refresh: false,
    targeting: { pos: "inline" },
  },
  {
    id: "below-fold",
    sizes: { mobile: [[300, 250]], tablet: [[728, 90]], desktop: [[728, 90]] },
    lazy: { fetchMarginPct: 150, renderMarginPct: 50 },
    refresh: standardRefresh,
    targeting: { pos: "btf" },
  },
];
