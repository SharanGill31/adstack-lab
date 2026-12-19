import type { ConsentSiteConfig, SiteConfig } from "../core/types";
import { APPNEXUS_TEST_PARAMS } from "./bidders";
import { DEFAULT_BIDDER_TIMEOUT_MS, DEFAULT_FLOOR_USD, priceGranularity } from "./prebid";

/**
 * 4095 is the largest id a TC string can hold and is not a registered CMP.
 * See docs/ARCHITECTURE.md (known limitations) for what that means for fill.
 */
const demoConsent: ConsentSiteConfig = {
  cmpId: 4095,
  cmpVersion: 1,
  gdprApplies: true,
  publisherCC: "GB",
};

const allSlots = ["top-leaderboard", "rail-mpu", "rail-halfpage", "in-article", "below-fold"];

export const sites: SiteConfig[] = [
  {
    id: "daily-ledger",
    name: "The Daily Ledger",
    mode: "prebid+gpt",
    slots: allSlots,
    // Google's public GPT test network. Units chosen by what they fill (see
    // docs/ARCHITECTURE.md, known limitations): nothing there fills 300x600, so
    // the half-page slot serves its 300x250 size.
    adUnitPaths: {
      "top-leaderboard": "/6355419/Travel/Europe/France",
      "rail-mpu": "/6355419/Travel/Europe/France/Paris",
      "rail-halfpage": "/6355419/Travel/Europe",
      "in-article": "/6355419/Travel/Europe/France",
      "below-fold": "/6355419/Travel/Europe",
    },
    targeting: {
      static: { vertical: "news" },
      sections: {
        // An elections campaign in GAM targets campaign_group=elections.
        elections: { campaign_group: "elections" },
      },
    },
    prebid: {
      bidders: [{ bidder: "appnexus", params: { ...APPNEXUS_TEST_PARAMS } }],
      timeoutMs: DEFAULT_BIDDER_TIMEOUT_MS,
      priceGranularity,
      floorUsd: DEFAULT_FLOOR_USD,
    },
    consent: demoConsent,
  },
  {
    id: "pitchside",
    name: "Pitchside",
    mode: "gpt-only",
    slots: allSlots,
    adUnitPaths: {
      "top-leaderboard": "/6355419/Travel/Europe/France",
      "rail-mpu": "/6355419/Travel/Europe",
      "rail-halfpage": "/6355419/Travel/Europe/France/Paris",
      "in-article": "/6355419/Travel/Europe",
      "below-fold": "/6355419/Travel/Europe/France/Paris",
    },
    targeting: {
      static: { vertical: "sport" },
    },
    consent: demoConsent,
  },
];
