/**
 * Bidders the demo can configure, with the params each one requires.
 * A site may only reference bidders listed here.
 */
export const bidderCatalog: Record<string, { requiredParams: string[] }> = {
  appnexus: { requiredParams: ["placementId"] },
};

/** Prebid's documented AppNexus test placement. Bids are not guaranteed. */
export const APPNEXUS_TEST_PARAMS = { placementId: 13144370 } as const;
