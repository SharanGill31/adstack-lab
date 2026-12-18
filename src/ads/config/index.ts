import type { AdConfig, SiteConfig, SlotConfig } from "../core/types";
import { bidderCatalog } from "./bidders";
import { breakpoints } from "./breakpoints";
import { sites } from "./sites";
import { slots } from "./slots";
import { assertValidAdConfig } from "./validate";

export const adConfig: AdConfig = { breakpoints, slots, sites };

// Fail fast: a bad config breaks the build and every test, not a live page.
assertValidAdConfig(adConfig, bidderCatalog);

export function getSiteConfig(siteId: string): SiteConfig | undefined {
  return sites.find((s) => s.id === siteId);
}

export function getSlotConfig(slotId: string): SlotConfig | undefined {
  return slots.find((s) => s.id === slotId);
}

/** The site's slots, in the order the site lists them. */
export function getSiteSlots(site: SiteConfig): SlotConfig[] {
  return site.slots.map((id) => {
    const slot = getSlotConfig(id);
    if (!slot) throw new Error(`Unknown slot "${id}" on site "${site.id}"`);
    return slot;
  });
}
