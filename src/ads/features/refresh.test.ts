import { describe, expect, it } from "vitest";
import type { RefreshConfig } from "../core/types";
import { FakeEnv } from "../testing/fakes";
import { canRefresh, createRefreshTracker, type RefreshState } from "./refresh";

const config: RefreshConfig = { minIntervalMs: 30_000, maxRefreshes: 2, viewThreshold: 0.5, viewDurationMs: 1_000 };

describe("canRefresh", () => {
  const ready: RefreshState = { refreshCount: 0, lastRenderAt: 0, inViewSince: 0, pageVisible: true, inFlight: false };

  it("allows a refresh exactly when every limit is met", () => {
    expect(canRefresh(ready, config, 30_000)).toEqual({ ok: true });
    expect(canRefresh({ ...ready, inViewSince: 29_000 }, config, 30_000)).toEqual({ ok: true });
  });

  it.each([
    ["not-refreshable", {}, false, 30_000],
    ["max-refreshes", { refreshCount: 2 }, config, 30_000],
    ["in-flight", { inFlight: true }, config, 30_000],
    ["tab-hidden", { pageVisible: false }, config, 30_000],
    ["min-interval", {}, config, 29_999],
    ["not-in-view", { inViewSince: null }, config, 30_000],
    ["view-duration", { inViewSince: 29_001 }, config, 30_000],
  ] as const)("blocks with %s", (reason, change, cfg, now) => {
    expect(canRefresh({ ...ready, ...change }, cfg, now)).toEqual({ ok: false, reason });
  });
});

describe("createRefreshTracker", () => {
  function setup() {
    const env = new FakeEnv();
    const log: string[] = [];
    const tracker = createRefreshTracker(env, {
      onRefresh: (divId, count) => log.push(`${divId} refresh ${count}`),
      onSkip: (divId, reason) => log.push(`${divId} skip ${reason}`),
    });
    return { env, log, tracker };
  }

  it("refreshes a slot in view once the interval has passed", () => {
    const { env, log, tracker } = setup();
    tracker.rendered("a", config);
    env.setInView("a", 1);
    env.advance(29_999);
    expect(log).toEqual([]);
    env.advance(1);
    expect(log).toEqual(["a refresh 1"]);
  });

  it("waits for the new ad to render before timing the next refresh", () => {
    const { env, log, tracker } = setup();
    tracker.rendered("a", config);
    env.setInView("a", 1);
    env.advance(90_000);
    expect(log).toEqual(["a refresh 1"]);
    tracker.rendered("a", config);
    env.advance(30_000);
    expect(log).toEqual(["a refresh 1", "a refresh 2"]);
  });

  it("stops for good at maxRefreshes", () => {
    const { env, log, tracker } = setup();
    env.setInView("a", 1);
    for (let i = 0; i < 4; i++) {
      tracker.rendered("a", config);
      env.setInView("a", 1);
      env.advance(60_000);
    }
    expect(log.filter((l) => l.includes("refresh "))).toEqual(["a refresh 1", "a refresh 2"]);
    env.setVisible(false);
    env.setVisible(true);
    env.advance(60_000);
    expect(log.filter((l) => l === "a skip max-refreshes")).toHaveLength(2); // one per render at the limit, none from the tab
  });

  it("skips a due slot that is out of view, then refreshes after 1s back in view", () => {
    const { env, log, tracker } = setup();
    tracker.rendered("a", config);
    env.setInView("a", 0.49);
    env.advance(40_000);
    expect(log).toEqual(["a skip not-in-view"]);
    env.setInView("a", 0.5);
    env.advance(999);
    expect(log).toHaveLength(1);
    env.advance(1);
    expect(log.at(-1)).toBe("a refresh 1");
  });

  it("needs the time in view to be uninterrupted", () => {
    const { env, log, tracker } = setup();
    tracker.rendered("a", config);
    env.advance(30_000);
    for (let i = 0; i < 3; i++) {
      env.setInView("a", 1);
      env.advance(900);
      env.setInView("a", 0);
      env.advance(900);
    }
    expect(log).toEqual(["a skip not-in-view"]);
  });

  it("never refreshes in a hidden tab, and starts the view time again on return", () => {
    const { env, log, tracker } = setup();
    tracker.rendered("a", config);
    env.setInView("a", 1);
    env.advance(10_000);
    env.setVisible(false);
    expect(log).toEqual(["a skip tab-hidden"]);
    env.advance(60_000);
    expect(log).toHaveLength(1);
    env.setVisible(true);
    env.advance(999);
    expect(log).toHaveLength(1);
    env.advance(1);
    expect(log.at(-1)).toBe("a refresh 1");
  });

  it("does not count time in the viewport of a hidden tab", () => {
    const { env, log, tracker } = setup();
    env.setVisible(false);
    tracker.rendered("a", config);
    env.setInView("a", 1);
    env.advance(60_000);
    expect(log).toEqual([]);
  });

  it("stops after untrack and disconnect, and releases its listeners", () => {
    const { env, log, tracker } = setup();
    for (const id of ["a", "b"]) {
      tracker.rendered(id, config);
      env.setInView(id, 1);
    }
    tracker.untrack("a");
    env.advance(30_000);
    expect(log).toEqual(["b refresh 1"]);
    tracker.rendered("b", config);
    tracker.disconnect();
    env.advance(60_000);
    expect(log).toHaveLength(1);
    expect(env.observers.every((o) => o.targets.size === 0)).toBe(true);
    expect(env.visibilityListenerCount).toBe(0);
  });

  it("never refreshes a slot it cannot observe", () => {
    const { env, log, tracker } = setup();
    env.missingElements.add("a");
    tracker.rendered("a", config);
    env.advance(60_000);
    expect(log).toEqual([]);
  });
});
