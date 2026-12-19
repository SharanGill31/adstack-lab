/**
 * Collects items added in the same tick and flushes them together, so slots
 * that register in one render go out in one auction and one ad request (SRA).
 */
export interface Batcher<T> {
  add(item: T): void;
  /** Drop pending items matching the predicate (e.g. a slot that was removed). */
  discard(predicate: (item: T) => boolean): void;
  /** Drop everything; a scheduled flush becomes a no-op. */
  clear(): void;
}

export function createBatcher<T>(schedule: (flush: () => void) => void, flush: (items: T[]) => void): Batcher<T> {
  let pending: T[] = [];
  let scheduled = false;

  return {
    add(item) {
      if (!pending.includes(item)) pending.push(item);
      if (scheduled) return;
      scheduled = true;
      schedule(() => {
        scheduled = false;
        const items = pending;
        pending = [];
        if (items.length > 0) flush(items);
      });
    },
    discard(predicate) {
      pending = pending.filter((item) => !predicate(item));
    },
    clear() {
      pending = [];
    },
  };
}
