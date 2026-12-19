import { describe, expect, it } from "vitest";
import { FakeEnv } from "../testing/fakes";
import { createLazyLoader } from "./lazy-load";

const lazy = { fetchMarginPct: 100, renderMarginPct: 25 };

function setup() {
  const env = new FakeEnv();
  const phases: string[] = [];
  const loader = createLazyLoader(env, (divId, phase) => phases.push(`${divId} ${phase}`));
  return { env, phases, loader };
}

describe("createLazyLoader", () => {
  it("reports fetch at the outer margin and render at the inner one", () => {
    const { env, phases, loader } = setup();
    loader.observe("a", lazy);
    env.scrollTo("a", 101);
    expect(phases).toEqual([]);
    env.scrollTo("a", 100);
    expect(phases).toEqual(["a fetch"]);
    env.scrollTo("a", 26);
    expect(phases).toEqual(["a fetch"]);
    env.scrollTo("a", 25);
    expect(phases).toEqual(["a fetch", "a render"]);
  });

  it("reports fetch before render when a slot jumps straight into view", () => {
    const { env, phases, loader } = setup();
    loader.observe("a", lazy);
    env.scrollTo("a", 0);
    expect(phases).toEqual(["a fetch", "a render"]);
  });

  it("reports each phase once, then stops watching", () => {
    const { env, phases, loader } = setup();
    loader.observe("a", lazy);
    env.scrollTo("a", 0);
    env.scrollTo("a", 500);
    env.scrollTo("a", 0);
    expect(phases).toHaveLength(2);
    expect(env.observers.every((o) => o.targets.size === 0)).toBe(true);
  });

  it("handles equal fetch and render margins", () => {
    const { env, phases, loader } = setup();
    loader.observe("a", { fetchMarginPct: 50, renderMarginPct: 50 });
    env.scrollTo("a", 50);
    expect(phases).toEqual(["a fetch", "a render"]);
    expect(env.observers).toHaveLength(1);
  });

  it("shares one observer per distinct margin, as a percentage of the viewport height", () => {
    const { env, loader } = setup();
    loader.observe("a", lazy);
    loader.observe("b", lazy);
    loader.observe("c", { fetchMarginPct: 150, renderMarginPct: 25 });
    expect(env.observers.map((o) => o.rootMargin).sort()).toEqual(["100% 0px", "150% 0px", "25% 0px"]);
  });

  it("stops reporting after unobserve and disconnect", () => {
    const { env, phases, loader } = setup();
    loader.observe("a", lazy);
    loader.observe("b", lazy);
    loader.unobserve("a");
    env.scrollTo("a", 0);
    expect(phases).toEqual([]);
    loader.disconnect();
    env.scrollTo("b", 0);
    expect(phases).toEqual([]);
    expect(env.observers.every((o) => o.targets.size === 0)).toBe(true);
  });

  it("loads at once if the container cannot be found", () => {
    const { env, phases, loader } = setup();
    env.missingElements.add("a");
    loader.observe("a", lazy);
    expect(phases).toEqual(["a fetch", "a render"]);
  });
});
