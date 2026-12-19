import { describe, expect, it } from "vitest";
import { EventBus, type AdEventMap } from "../core/events";
import type { BidInfo } from "../core/types";
import { describeEvent, formatVital, initialDebugState, LOG_LIMIT, reduceDebugState } from "./debug-state";

const bid: BidInfo = { bidder: "appnexus", cpm: 2.37, currency: "USD", status: "bid", mocked: true };
const page: AdEventMap["page:start"] = {
  pageViewId: "pv-1",
  page: { siteId: "daily-ledger", pageType: "front", section: "news", tags: [] },
  targeting: { site: "daily-ledger" },
};
const defined = (divId: string): AdEventMap["slot:defined"] => ({
  divId,
  slotId: divId,
  adUnitPath: "/1/x",
  sizes: [[728, 90]],
  breakpoint: "desktop",
  targeting: { pos: "top" },
});

function setup() {
  const bus = new EventBus({ now: () => 0 });
  return { bus, state: () => bus.history().reduce(reduceDebugState, initialDebugState) };
}

describe("reduceDebugState", () => {
  it("follows a slot from definition to viewable", () => {
    const { bus, state } = setup();
    const slot = () => state().slots[0];
    bus.emit("page:start", page);
    bus.emit("slot:defined", defined("a"));
    expect(slot()).toMatchObject({ status: "waiting", targeting: { pos: "top" } });

    bus.emit("auction:start", { bidder: "prebid", divIds: ["a"], timeoutMs: 1000 });
    expect(slot().status).toBe("bidding");
    expect(slot().auction?.result).toBeUndefined();

    const result = {
      auctionId: "1",
      durationMs: 80,
      timedOut: false,
      bySlot: { a: { bids: [bid], winner: bid, targeting: { hb_pb: "2.35" } } },
    };
    bus.emit("auction:end", { bidder: "prebid", divIds: ["a"], result, mocked: true });
    bus.emit("targeting:set", { scope: "slot", divId: "a", targeting: { hb_pb: "2.35" } });
    expect(slot()).toMatchObject({ status: "bids-in", targeting: { pos: "top", hb_pb: "2.35" } });
    expect(slot().auction).toEqual({
      bidder: "prebid",
      timeoutMs: 1000,
      result: { durationMs: 80, timedOut: false, bids: [bid], winner: bid },
    });

    bus.emit("slot:requested", { divId: "a", isEmpty: false });
    expect(slot().status).toBe("requested");
    bus.emit("slot:rendered", { divId: "a", isEmpty: false, size: [728, 90] });
    expect(slot()).toMatchObject({ status: "rendered", renderedSize: [728, 90] });
    bus.emit("slot:viewable", { divId: "a", isEmpty: false });
    expect(slot().status).toBe("viewable");
  });

  it("drops old hb_ keys when a refresh auction gets no bid, and keeps the rest", () => {
    const { bus, state } = setup();
    bus.emit("slot:defined", defined("a"));
    bus.emit("targeting:set", { scope: "slot", divId: "a", targeting: { hb_pb: "2.35" } });
    bus.emit("targeting:set", { scope: "slot", divId: "a", targeting: { refresh: "1" } });
    bus.emit("auction:start", { bidder: "prebid", divIds: ["a"], timeoutMs: 1000 });
    const result = { auctionId: "failed", durationMs: 0, timedOut: false, bySlot: {} };
    bus.emit("auction:end", { bidder: "prebid", divIds: ["a"], result, mocked: false });
    bus.emit("targeting:set", { scope: "slot", divId: "a", targeting: {} });
    bus.emit("refresh:fired", { divId: "a", count: 1 });
    expect(state().slots[0]).toMatchObject({ status: "bids-in", refreshCount: 1 });
    expect(state().slots[0].targeting).toEqual({ pos: "top", refresh: "1" });
  });

  it("shows why a slot was skipped or a refresh blocked, until the refresh fires", () => {
    const { bus, state } = setup();
    bus.emit("slot:skipped", { divId: "rail", slotId: "rail", reason: "no sizes at mobile" });
    bus.emit("slot:defined", defined("a"));
    bus.emit("refresh:skipped", { divId: "a", reason: "not-in-view" });
    expect(state().slots.map((s) => [s.slotId, s.status, s.note])).toEqual([
      ["rail", "skipped", "no sizes at mobile"],
      ["a", "waiting", "refresh blocked: not-in-view"],
    ]);
    bus.emit("refresh:fired", { divId: "a", count: 1 });
    expect(state().slots[1].note).toBeUndefined();
  });

  it("replaces the page and its slots on navigation, and keeps consent and vitals", () => {
    const { bus, state } = setup();
    bus.emit("consent:changed", { status: "accepted", gdprApplies: true });
    bus.emit("vitals:metric", { name: "LCP", value: 900, rating: "good" });
    bus.emit("page:start", page);
    bus.emit("slot:skipped", { divId: "old", slotId: "old", reason: "x" });
    bus.emit("slot:defined", defined("a"));
    bus.emit("slot:destroyed", { divId: "a" });
    expect(state().slots.map((s) => s.divId)).toEqual(["old"]);
    bus.emit("page:end", { pageViewId: "pv-1" });
    expect(state()).toMatchObject({ page: undefined, slots: [] });

    bus.emit("page:start", { ...page, pageViewId: "pv-2" });
    bus.emit("slot:defined", defined("b"));
    bus.emit("page:end", { pageViewId: "pv-1" }); // late: not the current page
    expect(state().page?.pageViewId).toBe("pv-2");
    expect(state().slots.map((s) => s.divId)).toEqual(["b"]);
    expect(state().consent?.status).toBe("accepted");
    expect(state().vitals.LCP?.value).toBe(900);
  });

  it("keeps the newest events first, up to the limit", () => {
    const { bus, state } = setup();
    for (let i = 0; i <= LOG_LIMIT; i++) bus.emit("error", { source: "x", message: String(i) });
    expect(state().log).toHaveLength(LOG_LIMIT);
    expect(state().eventCount).toBe(LOG_LIMIT + 1);
    expect(describeEvent(state().log[0])).toBe(`x: ${LOG_LIMIT}`);
  });
});

it("formats vitals in their own units", () => {
  expect(formatVital("CLS", 0.01234)).toBe("0.012");
  expect(formatVital("LCP", 1234.5)).toBe("1235 ms");
});
