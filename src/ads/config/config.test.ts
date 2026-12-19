import { describe, expect, it } from "vitest";
import { getArticles, getPublications } from "@/content";
import { bidderCatalog } from "./bidders";
import { adConfig, getSiteConfig, getSiteSlots } from "./index";
import { validateAdConfig } from "./validate";

describe("shipped ad config", () => {
  it("is valid", () => {
    expect(validateAdConfig(adConfig, bidderCatalog)).toEqual([]);
  });

  it("has a config for every publication in the content", () => {
    for (const pub of getPublications()) expect(getSiteConfig(pub.id), pub.id).toBeDefined();
  });

  it("covers both modes", () => {
    expect(getSiteConfig("daily-ledger")?.mode).toBe("prebid+gpt");
    expect(getSiteConfig("pitchside")?.mode).toBe("gpt-only");
  });

  it("uses Google's public test network for every ad unit", () => {
    for (const site of adConfig.sites) {
      for (const path of Object.values(site.adUnitPaths)) expect(path).toMatch(/^\/6355419\/Travel(\/|$)/);
    }
  });

  it("uses Prebid's documented AppNexus test placement", () => {
    const bidders = getSiteConfig("daily-ledger")?.prebid?.bidders ?? [];
    expect(bidders).toContainEqual(expect.objectContaining({ bidder: "appnexus", params: { placementId: 13144370 } }));
  });

  it("targets the elections section by config, and that section has articles", () => {
    expect(getSiteConfig("daily-ledger")?.targeting.sections?.elections).toEqual({ campaign_group: "elections" });
    expect(getArticles("daily-ledger").some((a) => a.section === "elections")).toBe(true);
  });

  it("has the slots from the brief", () => {
    const ledger = getSiteConfig("daily-ledger")!;
    const byId = Object.fromEntries(getSiteSlots(ledger).map((s) => [s.id, s]));
    expect(byId["top-leaderboard"].sizes).toMatchObject({ mobile: [[320, 50]], desktop: [[728, 90]] });
    expect(byId["rail-mpu"].sizes.desktop).toEqual([[300, 250]]);
    expect(byId["rail-halfpage"].sizes.desktop).toContainEqual([300, 600]);
    expect(byId["in-article"].sizes.mobile).toEqual([[300, 250]]);
    expect(byId["in-article"].lazy).not.toBe(false);
    expect(byId["below-fold"].lazy).not.toBe(false);
  });

  it("makes only the half-page and below-the-fold slots refreshable", () => {
    const refreshable = adConfig.slots.filter((s) => s.refresh).map((s) => s.id);
    expect(refreshable.sort()).toEqual(["below-fold", "rail-halfpage"]);
  });

  it("returns undefined for an unknown site", () => {
    expect(getSiteConfig("nope")).toBeUndefined();
  });
});

describe("consent config", () => {
  it("is identical on every site: one CMP serves the whole origin", () => {
    const [first, ...rest] = adConfig.sites.map((s) => s.consent);
    for (const c of rest) expect(c).toEqual(first);
  });
});
