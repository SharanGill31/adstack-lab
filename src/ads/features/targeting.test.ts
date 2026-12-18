import { describe, expect, it } from "vitest";
import { getSiteConfig } from "../config";
import type { PageContext, SiteConfig, SlotConfig } from "../core/types";
import { buildPageTargeting, buildSlotTargeting, MAX_TAGS, sanitizeValue } from "./targeting";

const ledger = getSiteConfig("daily-ledger")!;
const pitchside = getSiteConfig("pitchside")!;

const article = (over: Partial<PageContext> = {}): PageContext => ({
  siteId: "daily-ledger",
  pageType: "article",
  section: "news",
  tags: ["harbourford", "transport"],
  slug: "harbourford-ferry-terminal-decision",
  ...over,
});

describe("sanitizeValue", () => {
  it.each([
    ["Elections", "elections"],
    ["  Local Election 2026 ", "local-election-2026"],
    ["a/b?c=d", "a-b-c-d"],
    ["--x--", "x"],
    ["!!!", ""],
  ])("%j → %j", (input, expected) => {
    expect(sanitizeValue(input)).toBe(expected);
  });

  it("truncates to 40 characters without a trailing hyphen", () => {
    const out = sanitizeValue(`${"a".repeat(39)} b`);
    expect(out.length).toBeLessThanOrEqual(40);
    expect(out.endsWith("-")).toBe(false);
  });
});

describe("buildPageTargeting", () => {
  it("sends site, section, page type, slug, tags and static values", () => {
    expect(buildPageTargeting(ledger, article())).toEqual({
      vertical: "news",
      site: "daily-ledger",
      section: "news",
      pagetype: "article",
      slug: "harbourford-ferry-terminal-decision",
      tags: ["harbourford", "transport"],
    });
  });

  it("adds the elections campaign key-value on elections pages only, from config", () => {
    expect(buildPageTargeting(ledger, article({ section: "elections" }))).toMatchObject({
      section: "elections",
      campaign_group: "elections",
    });
    expect(buildPageTargeting(ledger, article())).not.toHaveProperty("campaign_group");
  });

  it("works for a site with no section rules", () => {
    const kv = buildPageTargeting(pitchside, { siteId: "pitchside", pageType: "front", section: "home", tags: [] });
    expect(kv).toEqual({ vertical: "sport", site: "pitchside", section: "home", pagetype: "front" });
  });

  it("lets values derived from the page win over config", () => {
    const site: SiteConfig = { ...ledger, targeting: { static: { section: "wrong" }, sections: { news: { site: "x" } } } };
    expect(buildPageTargeting(site, article())).toMatchObject({ section: "news", site: "daily-ledger" });
  });

  it("caps, sanitises and de-duplicates tags", () => {
    const tags = ["Vote", "vote", ...Array.from({ length: 20 }, (_, i) => `t${i}`)];
    const kv = buildPageTargeting(ledger, article({ tags }));
    expect(kv.tags).toHaveLength(MAX_TAGS - 1); // first 10, minus the duplicate
    expect((kv.tags as string[])[0]).toBe("vote");
  });

  it("drops keys whose values sanitise to nothing", () => {
    expect(buildPageTargeting(ledger, article({ tags: ["!!!"] }))).not.toHaveProperty("tags");
  });
});

describe("buildSlotTargeting", () => {
  const slot: SlotConfig = { id: "s", sizes: { mobile: [[1, 1]] }, lazy: false, refresh: false, targeting: { pos: "top" } };

  it("returns the slot's static values plus extras", () => {
    expect(buildSlotTargeting(slot)).toEqual({ pos: "top" });
    expect(buildSlotTargeting(slot, { refresh: "2" })).toEqual({ pos: "top", refresh: "2" });
  });
});
