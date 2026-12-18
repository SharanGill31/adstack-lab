import { describe, expect, it, vi } from "vitest";
import { EventBus, type AdEvent } from "./events";

function makeBus(capacity?: number) {
  let t = 0;
  const onListenerError = vi.fn();
  const bus = new EventBus({ now: () => ++t, capacity, onListenerError });
  return { bus, onListenerError };
}

describe("EventBus", () => {
  it("delivers typed payloads to listeners of that type only", () => {
    const { bus } = makeBus();
    const slotIds: string[] = [];
    const errors: string[] = [];
    bus.on("slot:destroyed", (p) => slotIds.push(p.divId));
    bus.on("error", (p) => errors.push(p.message));

    bus.emit("slot:destroyed", { divId: "a" });
    bus.emit("error", { source: "gpt", message: "boom" });

    expect(slotIds).toEqual(["a"]);
    expect(errors).toEqual(["boom"]);
  });

  it("stops delivering after unsubscribe", () => {
    const { bus } = makeBus();
    const fn = vi.fn();
    const off = bus.on("stage", fn);
    bus.emit("stage", { stage: "awaiting-consent" });
    off();
    bus.emit("stage", { stage: "ready" });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("delivers every event to onAny listeners with a timestamp", () => {
    const { bus } = makeBus();
    const seen: AdEvent[] = [];
    bus.onAny((e) => seen.push(e));
    bus.emit("stage", { stage: "ready" });
    bus.emit("refresh:fired", { divId: "x", count: 1 });
    expect(seen.map((e) => [e.type, e.at])).toEqual([
      ["stage", 1],
      ["refresh:fired", 2],
    ]);
  });

  it("keeps history in order and drops the oldest beyond capacity", () => {
    const { bus } = makeBus(2);
    bus.emit("slot:destroyed", { divId: "1" });
    bus.emit("slot:destroyed", { divId: "2" });
    bus.emit("slot:destroyed", { divId: "3" });
    const ids = bus.history().map((e) => (e.type === "slot:destroyed" ? e.payload.divId : null));
    expect(ids).toEqual(["2", "3"]);
  });

  it("returns a copy of history", () => {
    const { bus } = makeBus();
    bus.emit("stage", { stage: "ready" });
    (bus.history() as AdEvent[]).length = 0;
    expect(bus.history()).toHaveLength(1);
  });

  it("isolates a throwing listener and reports it", () => {
    const { bus, onListenerError } = makeBus();
    const after = vi.fn();
    bus.on("stage", () => {
      throw new Error("listener bug");
    });
    bus.on("stage", after);
    expect(() => bus.emit("stage", { stage: "ready" })).not.toThrow();
    expect(after).toHaveBeenCalled();
    expect(onListenerError).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({ type: "stage" }));
  });

  it("narrows payload by type in history", () => {
    const { bus } = makeBus();
    bus.emit("vitals:metric", { name: "CLS", value: 0, rating: "good" });
    const [event] = bus.history();
    if (event.type !== "vitals:metric") throw new Error("unexpected");
    // Compile-time check: payload is the vitals payload.
    expect(event.payload.name).toBe("CLS");
  });
});
