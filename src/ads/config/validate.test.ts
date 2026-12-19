import { describe, expect, it } from "vitest";
import type { AdConfig } from "../core/types";
import { AdConfigError, assertValidAdConfig, validateAdConfig, type BidderCatalog } from "./validate";

const catalog: BidderCatalog = { appnexus: { requiredParams: ["placementId"] } };

function baseConfig(): AdConfig {
  return {
    breakpoints: [
      { name: "mobile", minWidth: 0 },
      { name: "tablet", minWidth: 768 },
      { name: "desktop", minWidth: 1024 },
    ],
    slots: [
      {
        id: "top",
        sizes: { mobile: [[320, 50]], desktop: [[728, 90]] },
        lazy: false,
        refresh: false,
        targeting: { pos: "top" },
      },
      {
        id: "rail",
        sizes: { desktop: [[300, 600]] },
        lazy: { fetchMarginPct: 100, renderMarginPct: 25 },
        refresh: { minIntervalMs: 30_000, maxRefreshes: 5, viewThreshold: 0.5, viewDurationMs: 1_000 },
      },
    ],
    sites: [
      {
        id: "site-a",
        name: "Site A",
        mode: "prebid+gpt",
        slots: ["top", "rail"],
        adUnitPaths: { top: "/6355419/Travel", rail: "/6355419/Travel/Europe" },
        targeting: { static: { vertical: "news" }, sections: { elections: { campaign_group: "elections" } } },
        prebid: {
          bidders: [{ bidder: "appnexus", params: { placementId: 13144370 } }],
          timeoutMs: 1_000,
          priceGranularity: [
            { max: 5, increment: 0.05 },
            { max: 20, increment: 0.5 },
          ],
          floorUsd: 0.1,
        },
        consent: { cmpId: 4095, cmpVersion: 1, gdprApplies: true, publisherCC: "GB" },
      },
    ],
  };
}

/** Apply a mutation to a fresh valid config and return the errors. */
function errorsAfter(mutate: (c: AdConfig) => void): string[] {
  const config = baseConfig();
  mutate(config);
  return validateAdConfig(config, catalog);
}

describe("validateAdConfig", () => {
  it("accepts a valid config", () => {
    expect(validateAdConfig(baseConfig(), catalog)).toEqual([]);
  });

  describe("breakpoints", () => {
    it("rejects a wrong order or a missing breakpoint", () => {
      expect(errorsAfter((c) => c.breakpoints.reverse()).join()).toMatch(/exactly \[mobile, tablet, desktop\]/);
      expect(errorsAfter((c) => c.breakpoints.pop()).join()).toMatch(/exactly/);
    });

    it("rejects a first breakpoint that does not start at 0", () => {
      expect(errorsAfter((c) => (c.breakpoints[0].minWidth = 10)).join()).toMatch(/minWidth 0/);
    });

    it("rejects widths that do not increase", () => {
      expect(errorsAfter((c) => (c.breakpoints[2].minWidth = 768)).join()).toMatch(/"desktop" minWidth must be greater/);
    });
  });

  describe("slots", () => {
    it("rejects a refresh interval under 30 seconds", () => {
      const errors = errorsAfter((c) => {
        c.slots[1].refresh = { minIntervalMs: 29_999, maxRefreshes: 5, viewThreshold: 0.5, viewDurationMs: 1_000 };
      });
      expect(errors).toEqual(['slot "rail": refresh minIntervalMs must be >= 30000']);
    });

    it("rejects a view duration under 1 second, a bad threshold and a non-integer max", () => {
      const errors = errorsAfter((c) => {
        c.slots[1].refresh = { minIntervalMs: 30_000, maxRefreshes: 1.5, viewThreshold: 0, viewDurationMs: 500 };
      });
      expect(errors).toHaveLength(3);
      expect(errors.join()).toMatch(/maxRefreshes/);
      expect(errors.join()).toMatch(/viewThreshold/);
      expect(errors.join()).toMatch(/viewDurationMs/);
    });

    it("rejects a fetch margin smaller than the render margin", () => {
      const errors = errorsAfter((c) => (c.slots[1].lazy = { fetchMarginPct: 10, renderMarginPct: 50 }));
      expect(errors).toEqual(['slot "rail": lazy fetchMarginPct (10) must be >= renderMarginPct (50)']);
    });

    it("rejects negative lazy margins", () => {
      expect(errorsAfter((c) => (c.slots[1].lazy = { fetchMarginPct: 0, renderMarginPct: -1 })).join()).toMatch(/>= 0/);
    });

    it("rejects a slot with no sizes and non-integer sizes", () => {
      expect(errorsAfter((c) => (c.slots[0].sizes = { mobile: [] })).join()).toMatch(/at least one breakpoint/);
      expect(errorsAfter((c) => (c.slots[0].sizes = { mobile: [[320.5, 50]] })).join()).toMatch(/positive integers/);
    });

    it("rejects duplicate slot ids", () => {
      expect(errorsAfter((c) => (c.slots[1].id = "top")).join()).toMatch(/duplicate slot id "top"/);
    });

    it("rejects targeting keys and values GAM would refuse", () => {
      expect(errorsAfter((c) => (c.slots[0].targeting = { "Bad Key": "x" })).join()).toMatch(/targeting key "Bad Key"/);
      expect(errorsAfter((c) => (c.slots[0].targeting = { pos: "a".repeat(41) })).join()).toMatch(/targeting value/);
      expect(errorsAfter((c) => (c.slots[0].targeting = { pos: [] })).join()).toMatch(/has no values/);
    });
  });

  describe("sites", () => {
    it("rejects an unknown slot id", () => {
      const errors = errorsAfter((c) => {
        c.sites[0].slots.push("nope");
        c.sites[0].adUnitPaths.nope = "/6355419/Travel";
      });
      expect(errors).toEqual(['site "site-a": unknown slot "nope"']);
    });

    it("rejects a missing or malformed adUnitPath", () => {
      expect(errorsAfter((c) => delete c.sites[0].adUnitPaths.rail)).toEqual([
        'site "site-a": missing adUnitPath for slot "rail"',
      ]);
      expect(errorsAfter((c) => (c.sites[0].adUnitPaths.rail = "Travel/Europe")).join()).toMatch(/must look like/);
    });

    it("rejects an adUnitPath for a slot the site does not use", () => {
      expect(errorsAfter((c) => (c.sites[0].adUnitPaths.extra = "/1/x")).join()).toMatch(/"extra", which is not in slots/);
    });

    it("requires a prebid block for prebid+gpt", () => {
      expect(errorsAfter((c) => delete c.sites[0].prebid)).toEqual([
        'site "site-a": mode "prebid+gpt" requires a prebid block',
      ]);
    });

    it("accepts gpt-only with or without a prebid block", () => {
      expect(errorsAfter((c) => (c.sites[0].mode = "gpt-only"))).toEqual([]);
      expect(
        errorsAfter((c) => {
          c.sites[0].mode = "gpt-only";
          delete c.sites[0].prebid;
        }),
      ).toEqual([]);
    });

    it("rejects an unknown mode", () => {
      expect(errorsAfter((c) => ((c.sites[0] as { mode: string }).mode = "custom")).join()).toMatch(/unknown mode/);
    });

    it("rejects an unknown bidder, missing params and bidder slots not on the site", () => {
      expect(errorsAfter((c) => (c.sites[0].prebid!.bidders[0].bidder = "acme")).join()).toMatch(/unknown bidder "acme"/);
      expect(errorsAfter((c) => (c.sites[0].prebid!.bidders[0].params = {})).join()).toMatch(/missing param "placementId"/);
      expect(errorsAfter((c) => (c.sites[0].prebid!.bidders[0].slots = ["btf"])).join()).toMatch(/slot "btf" not on the site/);
    });

    it("rejects a bidder timeout outside 100–5000 ms", () => {
      expect(errorsAfter((c) => (c.sites[0].prebid!.timeoutMs = 50)).join()).toMatch(/timeoutMs/);
      expect(errorsAfter((c) => (c.sites[0].prebid!.timeoutMs = 6_000)).join()).toMatch(/timeoutMs/);
    });

    it("rejects price buckets that are not ascending or have a zero increment, and a negative floor", () => {
      const errors = errorsAfter((c) => {
        c.sites[0].prebid!.priceGranularity = [
          { max: 10, increment: 0.1 },
          { max: 5, increment: 0 },
        ];
        c.sites[0].prebid!.floorUsd = -1;
      });
      expect(errors.join()).toMatch(/ascending max/);
      expect(errors.join()).toMatch(/increment must be > 0/);
      expect(errors.join()).toMatch(/floorUsd/);
    });

    it("rejects an invalid CMP id and publisher country", () => {
      expect(errorsAfter((c) => (c.sites[0].consent.cmpId = 1)).join()).toMatch(/cmpId/);
      expect(errorsAfter((c) => (c.sites[0].consent.cmpId = 4096)).join()).toMatch(/cmpId/);
      expect(errorsAfter((c) => (c.sites[0].consent.publisherCC = "gb")).join()).toMatch(/publisherCC/);
    });

    it("rejects invalid section targeting", () => {
      expect(errorsAfter((c) => (c.sites[0].targeting.sections = { Elections: { a: "b" } })).join()).toMatch(/kebab-case/);
    });

    it("rejects duplicate site ids", () => {
      expect(errorsAfter((c) => c.sites.push(structuredClone(c.sites[0]))).join()).toMatch(/duplicate site id/);
    });
  });

  it("reports every problem at once", () => {
    const errors = errorsAfter((c) => {
      c.slots[1].refresh = { minIntervalMs: 1_000, maxRefreshes: 5, viewThreshold: 0.5, viewDurationMs: 1_000 };
      delete c.sites[0].prebid;
    });
    expect(errors).toHaveLength(2);
  });
});

describe("assertValidAdConfig", () => {
  it("throws an AdConfigError listing the errors", () => {
    const config = baseConfig();
    delete config.sites[0].prebid;
    expect(() => assertValidAdConfig(config, catalog)).toThrow(AdConfigError);
    expect(() => assertValidAdConfig(config, catalog)).toThrow(/requires a prebid block/);
  });
});
