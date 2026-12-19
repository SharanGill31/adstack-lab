import { describe, expect, it } from "vitest";
import { adConfig, getSiteConfig } from "../config";
import { FakeAdServer, FakeConsent, FakeEnv, FakeHeaderBidder, type CallLog } from "../testing/fakes";
import { AdManager } from "./ad-manager";
import { EventBus, type AdEvent } from "./events";
import type { ConsentStatus, PageContext } from "./types";

const ledger = getSiteConfig("daily-ledger")!;
const pitchside = getSiteConfig("pitchside")!;

const electionsPage: PageContext = {
  siteId: "daily-ledger",
  pageType: "article",
  section: "elections",
  tags: ["voting"],
  slug: "how-to-vote",
};

/** Let queued microtasks and resolved promises run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup({
  site = ledger,
  page = electionsPage,
  consent = "accepted" as ConsentStatus,
  bidder = true,
  width = 1280,
  mockBids = false,
} = {}) {
  const log: CallLog = [];
  const adServer = new FakeAdServer(log);
  const headerBidder = bidder ? new FakeHeaderBidder(log) : null;
  const fakeConsent = new FakeConsent(consent);
  const env = new FakeEnv();
  env.viewportWidth = width;
  const bus = new EventBus({ now: () => env.now() });
  const events: AdEvent[] = [];
  bus.onAny((e) => events.push(e));
  void fakeConsent.init();

  const manager = new AdManager({
    site,
    page,
    consent: fakeConsent,
    adServer,
    headerBidder,
    bus,
    env,
    breakpoints: adConfig.breakpoints,
    slotCatalog: adConfig.slots,
    flags: { mockBids },
    pageViewId: "pv-test",
  });
  const types = () => events.map((e) => e.type);
  return { manager, log, adServer, headerBidder, consent: fakeConsent, env, bus, events, types };
}

const TOP = "ad-daily-ledger-how-to-vote-top-leaderboard";
const RAIL = "ad-daily-ledger-how-to-vote-rail-mpu";
const INLINE = "ad-daily-ledger-how-to-vote-in-article";

describe("AdManager", () => {
  describe("consent gate", () => {
    it("makes no vendor call of any kind before the reader decides", async () => {
      const t = setup({ consent: "pending" });
      void t.manager.start();
      t.manager.registerSlot("top-leaderboard", TOP);
      await settle();

      expect(t.log).toEqual([]);
      expect(t.types()).toEqual(["stage"]);
      expect(t.events[0]).toMatchObject({ payload: { stage: "awaiting-consent" } });

      await t.consent.acceptAll();
      await settle();
      expect(t.log[0]).toMatch(/^(server|bidder)\.load/);
      expect(t.log).toContain(`server.refresh ${TOP}`);
    });

    it("loads both vendors with the decision; rejection means limited ads", async () => {
      const t = setup({ consent: "rejected", mockBids: true });
      await t.manager.start();
      expect(t.adServer.loadOptions).toMatchObject({ limitedAds: true, consent: { status: "rejected" } });
      expect(t.headerBidder!.loadOptions).toMatchObject({ mockBids: true, site: ledger, consent: { status: "rejected" } });
    });

    it("does nothing if destroyed while waiting for consent", async () => {
      const t = setup({ consent: "pending" });
      void t.manager.start();
      t.manager.registerSlot("top-leaderboard", TOP);
      t.manager.destroy();
      await t.consent.acceptAll();
      await settle();
      expect(t.log).toEqual([]);
      expect(t.types()).not.toContain("page:end"); // the page view never started
    });
  });

  describe("page load", () => {
    it("sets page targeting, including the elections rule, before defining any slot", async () => {
      const t = setup();
      t.manager.registerSlot("top-leaderboard", TOP);
      await t.manager.start();
      await settle();

      expect(t.adServer.pageTargeting).toMatchObject({
        site: "daily-ledger",
        section: "elections",
        campaign_group: "elections",
        pagetype: "article",
        tags: ["voting"],
      });
      expect(t.log.indexOf("server.setPageTargeting")).toBeLessThan(t.log.indexOf(`server.defineSlot ${TOP}`));
    });

    it("runs one auction for slots registered together, sets hb_ targeting, then sends one ad request", async () => {
      const t = setup();
      await t.manager.start();
      t.manager.registerSlot("top-leaderboard", TOP);
      t.manager.registerSlot("rail-mpu", RAIL);
      await settle();

      expect(t.log.filter((l) => !l.includes("load") && !l.includes("PageTargeting"))).toEqual([
        `server.defineSlot ${TOP}`,
        `server.display ${TOP}`,
        `server.defineSlot ${RAIL}`,
        `server.display ${RAIL}`,
        `bidder.requestBids ${TOP},${RAIL} timeout=1000`,
        `server.setSlotTargeting ${TOP} {"hb_pb":"1.50","hb_bidder":"appnexus","hb_adid":"ad-1-${TOP}"}`,
        `server.setSlotTargeting ${RAIL} {"hb_pb":"1.50","hb_bidder":"appnexus","hb_adid":"ad-1-${RAIL}"}`,
        `server.refresh ${TOP},${RAIL}`,
      ]);
      expect(t.adServer.slotTargeting.get(TOP)).toEqual({
        pos: "top",
        hb_pb: "1.50",
        hb_bidder: "appnexus",
        hb_adid: `ad-1-${TOP}`,
      });
    });

    it("emits events in order: auction, targeting, then the ad request", async () => {
      const t = setup({ mockBids: true });
      await t.manager.start();
      t.manager.registerSlot("top-leaderboard", TOP);
      await settle();
      t.adServer.emit("requested", { divId: TOP, isEmpty: false });
      t.adServer.emit("rendered", { divId: TOP, isEmpty: false, size: [728, 90] });

      expect(t.types()).toEqual([
        "stage",
        "stage",
        "targeting:set",
        "page:start",
        "stage",
        "slot:defined",
        "auction:start",
        "auction:end",
        "targeting:set",
        "slot:requested",
        "slot:rendered",
      ]);
      const end = t.events.find((e) => e.type === "auction:end");
      expect(end).toMatchObject({ payload: { bidder: "fake-prebid", mocked: true } });
    });

    it("queues slots registered before vendors are ready", async () => {
      const t = setup({ consent: "pending" });
      t.manager.registerSlot("top-leaderboard", TOP);
      t.manager.registerSlot("rail-mpu", RAIL);
      void t.manager.start();
      await t.consent.acceptAll();
      await settle();
      expect(t.log).toContain(`bidder.requestBids ${TOP},${RAIL} timeout=1000`);
      expect(t.log).toContain(`server.refresh ${TOP},${RAIL}`);
    });

    it("defines a slot with its sizes for the current breakpoint and the full size mapping", async () => {
      const t = setup({ width: 400 });
      await t.manager.start();
      t.manager.registerSlot("top-leaderboard", TOP);
      await settle();
      const slot = t.adServer.defined.get(TOP)!;
      expect(slot.sizes).toEqual([[320, 50]]);
      expect(slot.adUnitPath).toBe(ledger.adUnitPaths["top-leaderboard"]);
      expect(slot.sizeMapping.map((m) => m.minWidth)).toEqual([1024, 768, 0]);
      expect(t.headerBidder!.auctions[0][0]).toMatchObject({ divId: TOP, slotId: "top-leaderboard", sizes: [[320, 50]] });
    });

    it("skips a slot with no sizes at this breakpoint", async () => {
      const t = setup({ width: 400 });
      await t.manager.start();
      t.manager.registerSlot("rail-mpu", RAIL);
      await settle();
      expect(t.adServer.defined.size).toBe(0);
      expect(t.events.at(-1)).toMatchObject({ type: "slot:skipped", payload: { divId: RAIL, reason: "no sizes at mobile" } });
    });

    it("skips a slot the site does not configure", async () => {
      const t = setup({ site: { ...ledger, slots: ["top-leaderboard"], adUnitPaths: { "top-leaderboard": "/1/a" } } });
      await t.manager.start();
      t.manager.registerSlot("rail-mpu", RAIL);
      await settle();
      expect(t.adServer.defined.size).toBe(0);
      expect(t.types()).toContain("slot:skipped");
    });

    it("ignores a duplicate registration", async () => {
      const t = setup();
      await t.manager.start();
      t.manager.registerSlot("top-leaderboard", TOP);
      t.manager.registerSlot("top-leaderboard", TOP);
      await settle();
      expect(t.log.filter((l) => l.startsWith("server.defineSlot"))).toHaveLength(1);
    });

    it("forwards ad server events for its own slots only", async () => {
      const t = setup();
      await t.manager.start();
      t.manager.registerSlot("top-leaderboard", TOP);
      await settle();
      t.adServer.emit("viewable", { divId: "someone-else", isEmpty: false });
      t.adServer.emit("viewable", { divId: TOP, isEmpty: false });
      expect(t.events.filter((e) => e.type === "slot:viewable")).toHaveLength(1);
    });
  });

  describe("lazy slots", () => {
    const calls = (t: ReturnType<typeof setup>, id: string) =>
      t.log.filter((l) => /requestBids|refresh/.test(l) && l.includes(id)).map((l) => l.split(" ")[0]);

    async function withInline(opts: Parameters<typeof setup>[0] = {}) {
      const t = setup(opts);
      await t.manager.start();
      t.manager.registerSlot("top-leaderboard", TOP);
      t.manager.registerSlot("in-article", INLINE);
      await settle();
      return t;
    }

    it("defines a lazy slot up front, but runs no auction or request until it is near", async () => {
      const t = await withInline();
      expect(t.log).toContain(`server.defineSlot ${INLINE}`);
      expect(calls(t, TOP)).toEqual(["bidder.requestBids", "server.refresh"]);
      expect(calls(t, INLINE)).toEqual([]);
    });

    it("runs the auction at the fetch margin and the ad request at the render margin", async () => {
      const t = await withInline();
      t.env.scrollTo(INLINE, 100);
      await settle();
      expect(calls(t, INLINE)).toEqual(["bidder.requestBids"]);
      t.env.scrollTo(INLINE, 25);
      await settle();
      expect(calls(t, INLINE)).toEqual(["bidder.requestBids", "server.refresh"]);
      expect(t.events.filter((e) => e.type === "slot:lazy").map((e) => e.payload)).toEqual([
        { divId: INLINE, phase: "fetch" },
        { divId: INLINE, phase: "render" },
      ]);
    });

    it("waits for the auction when the render margin is reached first", async () => {
      const t = await withInline();
      t.headerBidder!.manual = true;
      t.env.scrollTo(INLINE, 0);
      await settle();
      expect(calls(t, INLINE)).toEqual(["bidder.requestBids"]);
      t.headerBidder!.resolveAuction();
      await settle();
      expect(calls(t, INLINE)).toEqual(["bidder.requestBids", "server.refresh"]);
    });

    it("stops watching slots that are unregistered or whose page view ended", async () => {
      const t = await withInline();
      t.manager.unregisterSlot(INLINE);
      t.env.scrollTo(INLINE, 0);
      await settle();
      expect(calls(t, INLINE)).toEqual([]);

      const gone = await withInline();
      gone.manager.destroy();
      gone.env.scrollTo(INLINE, 0);
      await settle();
      expect(calls(gone, INLINE)).toEqual([]);
      expect(gone.types()).not.toContain("slot:lazy");
    });

    it("loads lazily without a header bidder too", async () => {
      const t = await withInline({ bidder: false });
      expect(calls(t, INLINE)).toEqual([]);
      t.env.scrollTo(INLINE, 25);
      await settle();
      expect(calls(t, INLINE)).toEqual(["server.refresh"]);
    });
  });

  describe("viewable refresh", () => {
    const HALFPAGE = "ad-daily-ledger-how-to-vote-rail-halfpage";

    async function withRendered(slotId: string, divId: string, opts: Parameters<typeof setup>[0] = {}) {
      const t = setup(opts);
      await t.manager.start();
      t.manager.registerSlot(slotId, divId);
      await settle();
      t.adServer.emit("rendered", { divId, isEmpty: false });
      t.env.setInView(divId, 1);
      t.log.length = 0;
      t.events.length = 0;
      return t;
    }

    it("runs a new auction, sets refresh=n with fresh hb_ keys, then requests the ad", async () => {
      const t = await withRendered("rail-halfpage", HALFPAGE);
      t.env.advance(30_000);
      await settle();
      expect(t.log).toEqual([
        `server.setSlotTargeting ${HALFPAGE} {"refresh":"1"}`,
        `bidder.requestBids ${HALFPAGE} timeout=1000`,
        `server.setSlotTargeting ${HALFPAGE} {"hb_pb":"1.50","hb_bidder":"appnexus","hb_adid":"ad-2-${HALFPAGE}"}`,
        `server.refresh ${HALFPAGE}`,
      ]);
      expect(t.adServer.slotTargeting.get(HALFPAGE)).toMatchObject({ pos: "rail2", refresh: "1", hb_adid: `ad-2-${HALFPAGE}` });
      expect(t.events.at(-1)).toMatchObject({ type: "refresh:fired", payload: { divId: HALFPAGE, count: 1 } });

      t.adServer.emit("rendered", { divId: HALFPAGE, isEmpty: true }); // an empty render can refresh too
      t.env.advance(30_000);
      await settle();
      expect(t.events.at(-1)).toMatchObject({ type: "refresh:fired", payload: { count: 2 } });
    });

    it("reports why a due slot was skipped", async () => {
      const t = await withRendered("rail-halfpage", HALFPAGE);
      t.env.setInView(HALFPAGE, 0.2);
      t.env.advance(30_000);
      await settle();
      expect(t.log).toEqual([]);
      expect(t.events.map((e) => [e.type, e.payload])).toEqual([["refresh:skipped", { divId: HALFPAGE, reason: "not-in-view" }]]);
    });

    it("never refreshes a slot whose config has refresh off", async () => {
      const t = await withRendered("top-leaderboard", TOP);
      t.env.advance(600_000);
      await settle();
      expect(t.log).toEqual([]);
    });

    it("refreshes without a header bidder too", async () => {
      const t = await withRendered("rail-halfpage", HALFPAGE, { bidder: false });
      t.env.advance(30_000);
      await settle();
      expect(t.log).toEqual([`server.setSlotTargeting ${HALFPAGE} {"refresh":"1"}`, `server.refresh ${HALFPAGE}`]);
    });

    it("stops when the slot is unregistered or the page view ends", async () => {
      for (const stop of ["unregister", "destroy"] as const) {
        const t = await withRendered("rail-halfpage", HALFPAGE);
        if (stop === "unregister") t.manager.unregisterSlot(HALFPAGE);
        else t.manager.destroy();
        t.env.advance(60_000);
        await settle();
        expect(t.log.some((l) => /requestBids|server\.refresh/.test(l))).toBe(false);
      }
    });

    it("asks bidders for the sizes of the current viewport, not the one at page load", async () => {
      const t = setup();
      await t.manager.start();
      const id = "ad-daily-ledger-how-to-vote-below-fold";
      t.manager.registerSlot("below-fold", id);
      t.env.scrollTo(id, 0);
      await settle();
      t.adServer.emit("rendered", { divId: id, isEmpty: false });
      t.env.setInView(id, 1);
      t.env.viewportWidth = 400;
      t.env.advance(30_000);
      await settle();
      expect(t.headerBidder!.auctions.map(([slot]) => slot.sizes)).toEqual([[[728, 90]], [[300, 250]]]);
    });
  });

  describe("gpt-only site (no header bidder)", () => {
    it("requests ads without any auction, using the same code path", async () => {
      const t = setup({
        site: pitchside,
        page: { siteId: "pitchside", pageType: "front", section: "home", tags: [] },
        bidder: false,
      });
      await t.manager.start();
      t.manager.registerSlot("top-leaderboard", "a");
      t.manager.registerSlot("rail-mpu", "b");
      await settle();

      expect(t.log.some((l) => l.startsWith("bidder."))).toBe(false);
      expect(t.types()).not.toContain("auction:start");
      expect(t.log).toContain("server.refresh a,b");
      expect(t.adServer.pageTargeting).toMatchObject({ site: "pitchside", vertical: "sport" });
    });
  });

  describe("teardown", () => {
    it("destroys every slot, tells the bidder, and ends the page view", async () => {
      const t = setup();
      await t.manager.start();
      t.manager.registerSlot("top-leaderboard", TOP);
      t.manager.registerSlot("rail-mpu", RAIL);
      await settle();
      t.manager.destroy();

      expect(t.log).toContain(`server.destroySlots ${TOP},${RAIL}`);
      expect(t.log).toContain(`bidder.removeSlots ${TOP},${RAIL}`);
      expect(t.types().slice(-3)).toEqual(["slot:destroyed", "slot:destroyed", "page:end"]);
      expect(t.adServer.listenerCount).toBe(0);
    });

    it("ignores an auction result that arrives after destroy", async () => {
      const t = setup();
      t.headerBidder!.manual = true;
      await t.manager.start();
      t.manager.registerSlot("top-leaderboard", TOP);
      await settle();
      expect(t.headerBidder!.pendingCount).toBe(1);

      t.manager.destroy();
      t.headerBidder!.resolveAuction();
      await settle();

      expect(t.log.some((l) => l.startsWith("server.setSlotTargeting"))).toBe(false);
      expect(t.log.some((l) => l.startsWith("server.refresh"))).toBe(false);
      expect(t.types()).not.toContain("auction:end");
    });

    it("drops a slot unregistered during its auction and still serves the others", async () => {
      const t = setup();
      t.headerBidder!.manual = true;
      await t.manager.start();
      t.manager.registerSlot("top-leaderboard", TOP);
      t.manager.registerSlot("rail-mpu", RAIL);
      await settle();

      t.manager.unregisterSlot(RAIL);
      t.headerBidder!.resolveAuction();
      await settle();

      expect(t.log).toContain(`server.destroySlots ${RAIL}`);
      expect(t.log).toContain(`bidder.removeSlots ${RAIL}`);
      expect(t.log.some((l) => l.startsWith(`server.setSlotTargeting ${RAIL}`))).toBe(false);
      expect(t.log).toContain(`server.refresh ${TOP}`);
    });

    it("drops a slot unregistered before its batch runs", async () => {
      const t = setup();
      await t.manager.start();
      t.manager.registerSlot("top-leaderboard", TOP);
      t.manager.registerSlot("rail-mpu", RAIL);
      t.manager.unregisterSlot(RAIL);
      await settle();
      expect(t.headerBidder!.auctions).toEqual([[expect.objectContaining({ divId: TOP })]]);
    });

    it("unregistering an unknown or queued slot is harmless", async () => {
      const t = setup({ consent: "pending" });
      t.manager.registerSlot("top-leaderboard", TOP);
      t.manager.unregisterSlot(TOP);
      t.manager.unregisterSlot("nope");
      void t.manager.start();
      await t.consent.acceptAll();
      await settle();
      expect(t.log.some((l) => l.startsWith("server.defineSlot"))).toBe(false);
    });

    it("destroy is idempotent", async () => {
      const t = setup();
      await t.manager.start();
      t.manager.destroy();
      t.manager.destroy();
      expect(t.types().filter((x) => x === "page:end")).toHaveLength(1);
    });
  });

  describe("resilience", () => {
    it("serves ads without header bidding if the bidder fails to load", async () => {
      const t = setup();
      t.headerBidder!.failLoad = true;
      await t.manager.start();
      t.manager.registerSlot("top-leaderboard", TOP);
      await settle();

      expect(t.events.find((e) => e.type === "error")).toMatchObject({ payload: { source: "fake-prebid" } });
      expect(t.log.some((l) => l.startsWith("bidder.requestBids"))).toBe(false);
      expect(t.log).toContain(`server.refresh ${TOP}`);
    });

    it("stops if the ad server fails to load", async () => {
      const t = setup();
      t.adServer.failLoad = true;
      await t.manager.start();
      t.manager.registerSlot("top-leaderboard", TOP);
      await settle();

      expect(t.events.find((e) => e.type === "error")).toMatchObject({ payload: { source: "fake-gpt" } });
      expect(t.log.some((l) => l.startsWith("server.defineSlot"))).toBe(false);
      expect(t.types()).not.toContain("page:start");
    });

    it("still requests the ad if an auction throws", async () => {
      const t = setup();
      t.headerBidder!.throwOnRequest = true;
      await t.manager.start();
      t.manager.registerSlot("top-leaderboard", TOP);
      await settle();
      expect(t.types()).toContain("error");
      expect(t.log).toContain(`server.setSlotTargeting ${TOP} {}`);
      expect(t.log).toContain(`server.refresh ${TOP}`);
    });

    it("never requests the same slot twice for one page load", async () => {
      const t = setup();
      await t.manager.start();
      t.manager.registerSlot("top-leaderboard", TOP);
      await settle();
      await settle();
      expect(t.log.filter((l) => l.startsWith("server.refresh"))).toHaveLength(1);
    });
  });
});
