import { BREAKPOINTS, type Breakpoint, type BreakpointConfig, type Size, type SlotConfig } from "../core/types";

/** The breakpoint whose range contains `width`. */
export function resolveBreakpoint(width: number, breakpoints: BreakpointConfig[]): Breakpoint {
  let match = breakpoints[0];
  for (const bp of breakpoints) if (width >= bp.minWidth) match = bp;
  return match.name;
}

export function sizesFor(slot: SlotConfig, breakpoint: Breakpoint): Size[] {
  return slot.sizes[breakpoint] ?? [];
}

/** The tallest creative at this breakpoint: the height to reserve. 0 = not served. */
export function reservedHeight(slot: SlotConfig, breakpoint: Breakpoint): number {
  return Math.max(0, ...sizesFor(slot, breakpoint).map(([, h]) => h));
}

export function reservedHeights(slot: SlotConfig): Record<Breakpoint, number> {
  return Object.fromEntries(BREAKPOINTS.map((bp) => [bp, reservedHeight(slot, bp)])) as Record<Breakpoint, number>;
}

/**
 * Size mapping for the ad server: one entry per breakpoint, widest first.
 * An empty size list means "no ad at this viewport".
 */
export function buildSizeMapping(
  slot: SlotConfig,
  breakpoints: BreakpointConfig[],
): Array<{ minWidth: number; sizes: Size[] }> {
  return [...breakpoints]
    .sort((a, b) => b.minWidth - a.minWidth)
    .map((bp) => ({ minWidth: bp.minWidth, sizes: sizesFor(slot, bp.name) }));
}

/**
 * Deterministic, readable and unique per mounted page: Next keeps the previous
 * route mounted (hidden), so two pages can be in the DOM at once.
 */
export function slotDivId(siteId: string, pageKey: string, slotId: string): string {
  return `ad-${siteId}-${pageKey}-${slotId}`;
}
