import { describe, expect, it, vi } from "vitest";
import { createBatcher } from "./batching";

function manualScheduler() {
  const queue: Array<() => void> = [];
  return { schedule: (fn: () => void) => queue.push(fn), run: () => queue.splice(0).forEach((fn) => fn()), queue };
}

describe("createBatcher", () => {
  it("flushes items added before the scheduled flush together, once", () => {
    const s = manualScheduler();
    const flush = vi.fn();
    const b = createBatcher(s.schedule, flush);
    b.add("a");
    b.add("b");
    b.add("a");
    expect(s.queue).toHaveLength(1);
    s.run();
    expect(flush).toHaveBeenCalledExactlyOnceWith(["a", "b"]);
  });

  it("starts a new batch after a flush", () => {
    const s = manualScheduler();
    const flush = vi.fn();
    const b = createBatcher(s.schedule, flush);
    b.add(1);
    s.run();
    b.add(2);
    s.run();
    expect(flush.mock.calls).toEqual([[[1]], [[2]]]);
  });

  it("discards matching items and skips an empty flush", () => {
    const s = manualScheduler();
    const flush = vi.fn();
    const b = createBatcher(s.schedule, flush);
    b.add("a");
    b.add("b");
    b.discard((x) => x === "a");
    s.run();
    expect(flush).toHaveBeenCalledExactlyOnceWith(["b"]);

    b.add("c");
    b.clear();
    s.run();
    expect(flush).toHaveBeenCalledTimes(1);
  });

  it("works with queueMicrotask", async () => {
    const flush = vi.fn();
    const b = createBatcher(queueMicrotask, flush);
    b.add("x");
    b.add("y");
    await Promise.resolve();
    expect(flush).toHaveBeenCalledExactlyOnceWith(["x", "y"]);
  });
});
