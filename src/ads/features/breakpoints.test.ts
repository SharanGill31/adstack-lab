import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { breakpoints } from "../config/breakpoints";
import { getSlotConfig } from "../config";
import type { SlotConfig } from "../core/types";
import { buildSizeMapping, reservedHeight, reservedHeights, resolveBreakpoint, slotDivId } from "./breakpoints";

const slot: SlotConfig = {
  id: "s",
  sizes: { mobile: [[320, 50]], desktop: [[300, 600], [300, 250]] },
  lazy: false,
  refresh: false,
};

describe("resolveBreakpoint", () => {
  it.each([
    [0, "mobile"],
    [767, "mobile"],
    [768, "tablet"],
    [1023, "tablet"],
    [1024, "desktop"],
    [2560, "desktop"],
  ] as const)("%i px → %s", (width, expected) => {
    expect(resolveBreakpoint(width, breakpoints)).toBe(expected);
  });
});

describe("reserved heights", () => {
  it("reserves the tallest size, and 0 where the slot is not served", () => {
    expect(reservedHeight(slot, "desktop")).toBe(600);
    expect(reservedHeight(slot, "mobile")).toBe(50);
    expect(reservedHeights(slot)).toEqual({ mobile: 50, tablet: 0, desktop: 600 });
  });

  it("matches the brief for the shipped slots", () => {
    expect(reservedHeights(getSlotConfig("top-leaderboard")!)).toEqual({ mobile: 50, tablet: 90, desktop: 90 });
    expect(reservedHeights(getSlotConfig("rail-halfpage")!)).toEqual({ mobile: 0, tablet: 0, desktop: 600 });
    expect(reservedHeights(getSlotConfig("in-article")!)).toEqual({ mobile: 250, tablet: 250, desktop: 250 });
  });
});

describe("buildSizeMapping", () => {
  it("lists every breakpoint widest first, with [] where the slot is not served", () => {
    expect(buildSizeMapping(slot, breakpoints)).toEqual([
      { minWidth: 1024, sizes: [[300, 600], [300, 250]] },
      { minWidth: 768, sizes: [] },
      { minWidth: 0, sizes: [[320, 50]] },
    ]);
  });
});

describe("slotDivId", () => {
  it("is readable and unique per site, page and slot", () => {
    expect(slotDivId("pitchside", "front", "top-leaderboard")).toBe("ad-pitchside-front-top-leaderboard");
    expect(slotDivId("a", "x", "s")).not.toBe(slotDivId("a", "y", "s"));
  });
});

describe("globals.css", () => {
  it("uses the same breakpoints as the ad config", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    const block = css.slice(css.indexOf(".ad-slot {"));
    const widths = [...block.matchAll(/@media \(min-width: (\d+)px\)\s*\{\s*\.ad-slot \{/g)].map((m) => Number(m[1]));
    expect(widths).toEqual(breakpoints.filter((b) => b.minWidth > 0).map((b) => b.minWidth));
  });
});
