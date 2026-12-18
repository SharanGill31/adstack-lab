import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ResolvedSlot } from "../../core/types";
import { GPT_URL, GptAdServer } from "./gpt-ad-server";

/** Minimal googletag double: records calls, runs cmd immediately once "loaded". */
function fakeGoogletag() {
  const log: string[] = [];
  const handlers: Record<string, (e: unknown) => void> = {};
  const pageTargeting = new Map<string, string | string[]>();
  const slots = new Map<string, { targeting: Map<string, string | string[]> }>();

  function makeSlot(path: string, divId: string) {
    const targeting = new Map<string, string | string[]>();
    const slot = {
      path,
      targeting,
      getSlotElementId: () => divId,
      defineSizeMapping: (m: unknown) => (log.push(`sizeMapping ${divId} ${JSON.stringify(m)}`), slot),
      setTargeting: (k: string, v: string | string[]) => (targeting.set(k, v), slot),
      clearTargeting: (k: string) => (targeting.delete(k), slot),
      getTargetingKeys: () => [...targeting.keys()],
      addService: () => slot,
    };
    return slot;
  }
  type FakeSlot = ReturnType<typeof makeSlot>;

  const pubads = {
    disableInitialLoad: () => log.push("disableInitialLoad"),
    enableSingleRequest: () => log.push("enableSingleRequest"),
    setPrivacySettings: () => log.push("setPrivacySettings"),
    setTargeting: (k: string, v: string | string[]) => pageTargeting.set(k, v),
    clearTargeting: (k: string) => pageTargeting.delete(k),
    addEventListener: (name: string, h: (e: unknown) => void) => (handlers[name] = h),
    refresh: (slots: FakeSlot[]) => log.push(`refresh ${slots.map((s) => s.getSlotElementId()).join(",")}`),
  };
  const gt = {
    cmd: [] as Array<() => void>,
    pubads: () => pubads,
    enableServices: () => log.push("enableServices"),
    defineSlot: (path: string, sizes: unknown, divId: string) => {
      log.push(`defineSlot ${path} ${JSON.stringify(sizes)} ${divId}`);
      const created = makeSlot(path, divId);
      slots.set(divId, created);
      return created;
    },
    sizeMapping: () => {
      const entries: unknown[] = [];
      const builder = { addSize: (v: unknown, s: unknown) => (entries.push([v, s]), builder), build: () => entries };
      return builder;
    },
    display: (id: string) => log.push(`display ${id}`),
    destroySlots: (slots: FakeSlot[]) => (log.push(`destroySlots ${slots.map((s) => s.getSlotElementId()).join(",")}`), true),
  };
  /** Simulate gpt.js arriving: run the queue, then execute pushes immediately. */
  const boot = () => {
    const queued = gt.cmd;
    gt.cmd = { push: (fn: () => void) => fn() } as unknown as Array<() => void>;
    queued.forEach((fn) => fn());
  };
  return { gt, log, handlers, pageTargeting, slots, boot };
}

const slot: ResolvedSlot = {
  slotId: "rail-halfpage",
  divId: "ad-x",
  adUnitPath: "/6355419/Travel",
  sizes: [[300, 600], [300, 250]],
  sizeMapping: [
    { minWidth: 1024, sizes: [[300, 600], [300, 250]] },
    { minWidth: 768, sizes: [] },
    { minWidth: 0, sizes: [[300, 250]] },
  ],
  targeting: { pos: "rail2" },
  config: { id: "rail-halfpage", sizes: {}, lazy: false, refresh: false },
};

describe("GptAdServer", () => {
  let fake: ReturnType<typeof fakeGoogletag>;
  let global: { googletag?: unknown };
  let loadScript: ReturnType<typeof vi.fn<(url: string) => Promise<void>>>;
  let server: GptAdServer;

  beforeEach(async () => {
    fake = fakeGoogletag();
    global = { googletag: fake.gt };
    loadScript = vi.fn(async () => fake.boot());
    server = new GptAdServer({ loadScript, global: global as never });
    await server.load();
  });

  it("loads gpt.js once, disables initial load, enables SRA and services, without setPrivacySettings", async () => {
    await server.load();
    expect(loadScript).toHaveBeenCalledExactlyOnceWith(GPT_URL);
    expect(fake.log).toEqual(["disableInitialLoad", "enableSingleRequest", "enableServices"]);
  });

  it("rejects if the script fails to load", async () => {
    const s = new GptAdServer({ loadScript: async () => Promise.reject(new Error("blocked")), global: {} as never });
    await expect(s.load()).rejects.toThrow("blocked");
  });

  it("defines a slot with every size, the size mapping and slot targeting", () => {
    server.defineSlot(slot);
    expect(fake.log).toContain('defineSlot /6355419/Travel [[300,600],[300,250]] ad-x');
    expect(fake.log).toContain(
      'sizeMapping ad-x [[[1024,0],[[300,600],[300,250]]],[[768,0],[]],[[0,0],[[300,250]]]]',
    );
  });

  it("replaces page targeting rather than accumulating it", () => {
    server.setPageTargeting({ section: "elections", campaign_group: "elections" });
    server.setPageTargeting({ section: "news" });
    expect(Object.fromEntries(fake.pageTargeting)).toEqual({ section: "news" });
  });

  it("clears stale hb_ keys before setting new ones, keeping other keys", () => {
    server.defineSlot(slot);
    server.setSlotTargeting("ad-x", { hb_pb: "1.50", hb_bidder: "appnexus" });
    server.setSlotTargeting("ad-x", { hb_pb: "2.00" }, { clearPrefix: "hb_" });
    expect(Object.fromEntries(fake.slots.get("ad-x")!.targeting)).toEqual({ pos: "rail2", hb_pb: "2.00" });
  });

  it("displays and refreshes only slots it defined, in one call", () => {
    server.defineSlot(slot);
    server.defineSlot({ ...slot, divId: "ad-y" });
    server.display("ad-x");
    server.display("unknown");
    server.refresh(["ad-x", "ad-y", "unknown"]);
    expect(fake.log).toContain("display ad-x");
    expect(fake.log).not.toContain("display unknown");
    expect(fake.log).toContain("refresh ad-x,ad-y");
  });

  it("destroys slots and forgets them", () => {
    server.defineSlot(slot);
    server.destroySlots(["ad-x"]);
    server.refresh(["ad-x"]);
    expect(fake.log).toContain("destroySlots ad-x");
    expect(fake.log.some((l) => l.startsWith("refresh"))).toBe(false);
  });

  it("replaces a slot defined again on the same div", () => {
    server.defineSlot(slot);
    server.defineSlot(slot);
    expect(fake.log.filter((l) => l === "destroySlots ad-x")).toHaveLength(1);
  });

  it("maps GPT events to requested, rendered and viewable", () => {
    const events: unknown[] = [];
    server.onEvent((e) => events.push(e));
    const s = { getSlotElementId: () => "ad-x" };
    fake.handlers.slotRequested({ slot: s });
    fake.handlers.slotRenderEnded({ slot: s, isEmpty: false, size: [300, 250], lineItemId: 1, creativeId: 2 });
    fake.handlers.impressionViewable({ slot: s });
    expect(events).toEqual([
      { type: "requested", info: { divId: "ad-x", isEmpty: false } },
      { type: "rendered", info: { divId: "ad-x", isEmpty: false, size: [300, 250], lineItemId: 1, creativeId: 2 } },
      { type: "viewable", info: { divId: "ad-x", isEmpty: false } },
    ]);
  });

  it("does nothing before load()", () => {
    const g: { googletag?: unknown } = {};
    const s = new GptAdServer({ global: g as never });
    s.refresh(["a"]);
    expect(g.googletag).toBeUndefined();
  });
});
