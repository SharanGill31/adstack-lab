import type { AdEvent, AdEventMap, Stage } from "../core/events";
import type { BidInfo, ConsentState, KeyValues, PageContext, Size } from "../core/types";

export type SlotStatus = "waiting" | "bidding" | "bids-in" | "requested" | "rendered" | "empty" | "viewable" | "skipped";

export interface DebugAuction {
  bidder: string;
  timeoutMs: number;
  /** Undefined while the auction runs. */
  result?: { durationMs: number; timedOut: boolean; bids: BidInfo[]; winner?: BidInfo };
}

export interface DebugSlot {
  divId: string;
  slotId: string;
  status: SlotStatus;
  sizes: Size[];
  /** Everything set on the ad server slot so far. */
  targeting: KeyValues;
  /** The latest auction. Undefined when no header bidder takes part. */
  auction?: DebugAuction;
  renderedSize?: Size;
  /** The last lazy-loading margin crossed. */
  lazyPhase?: "fetch" | "render";
  refreshCount: number;
  /** Why the slot was not served, or why its last refresh was blocked. */
  note?: string;
}

export interface DebugState {
  consent?: ConsentState;
  stage?: Stage;
  page?: { pageViewId: string; targeting: KeyValues };
  /** In the order they were defined. */
  slots: DebugSlot[];
  vitals: { [N in AdEventMap["vitals:metric"]["name"]]?: AdEventMap["vitals:metric"] };
  errors: AdEventMap["error"][];
  eventCount: number;
  /** Newest first, at most LOG_LIMIT. */
  log: AdEvent[];
}

export const LOG_LIMIT = 100;

export const initialDebugState: DebugState = { slots: [], vitals: {}, errors: [], eventCount: 0, log: [] };

/** What the debug panel shows, built only from bus events. */
export function reduceDebugState(previous: DebugState, event: AdEvent): DebugState {
  const state = { ...previous, eventCount: previous.eventCount + 1, log: [event, ...previous.log].slice(0, LOG_LIMIT) };
  const update = (divIds: string[], change: (slot: DebugSlot) => Partial<DebugSlot>): DebugState => ({
    ...state,
    slots: state.slots.map((slot) => (divIds.includes(slot.divId) ? { ...slot, ...change(slot) } : slot)),
  });
  const add = (slot: DebugSlot): DebugState => ({
    ...state,
    slots: [...state.slots.filter((s) => s.divId !== slot.divId), slot],
  });

  switch (event.type) {
    case "consent:changed":
      return { ...state, consent: event.payload };
    case "stage":
      return { ...state, stage: event.payload.stage };
    case "page:start": {
      const { pageViewId, targeting } = event.payload;
      // Slots are only defined after this, so anything left is from an earlier page.
      return { ...state, page: { pageViewId, targeting }, slots: [] };
    }
    case "page:end":
      return state.page?.pageViewId === event.payload.pageViewId ? { ...state, page: undefined, slots: [] } : state;
    case "slot:defined": {
      const { divId, slotId, sizes, targeting } = event.payload;
      return add({ divId, slotId, sizes, targeting, status: "waiting", refreshCount: 0 });
    }
    case "slot:skipped": {
      const { divId, slotId, reason } = event.payload;
      return add({ divId, slotId, sizes: [], targeting: {}, status: "skipped", refreshCount: 0, note: reason });
    }
    case "slot:lazy": {
      const { divId, phase } = event.payload;
      return update([divId], () => ({ lazyPhase: phase }));
    }
    case "auction:start": {
      const { bidder, timeoutMs, divIds } = event.payload;
      return update(divIds, () => ({ status: "bidding", auction: { bidder, timeoutMs } }));
    }
    case "auction:end": {
      const { divIds, result } = event.payload;
      const { durationMs, timedOut, bySlot } = result;
      return update(divIds, ({ divId, targeting, auction }) => ({
        status: "bids-in",
        // The new hb_ keys replace the old ones; they follow in targeting:set.
        targeting: Object.fromEntries(Object.entries(targeting).filter(([key]) => !key.startsWith("hb_"))),
        auction: auction && {
          ...auction,
          result: { durationMs, timedOut, bids: bySlot[divId]?.bids ?? [], winner: bySlot[divId]?.winner },
        },
      }));
    }
    case "targeting:set": {
      const { scope, divId, targeting } = event.payload;
      if (scope === "page" || !divId) return state; // page:start carries the page's key-values
      return update([divId], (slot) => ({ targeting: { ...slot.targeting, ...targeting } }));
    }
    case "slot:requested":
      return update([event.payload.divId], () => ({ status: "requested" }));
    case "slot:rendered": {
      const { divId, isEmpty, size } = event.payload;
      return update([divId], () => ({ status: isEmpty ? "empty" : "rendered", renderedSize: size }));
    }
    case "slot:viewable":
      return update([event.payload.divId], () => ({ status: "viewable" }));
    case "refresh:fired": {
      const { divId, count } = event.payload;
      return update([divId], () => ({ refreshCount: count, note: undefined }));
    }
    case "refresh:skipped": {
      const { divId, reason } = event.payload;
      return update([divId], () => ({ note: `refresh blocked: ${reason}` }));
    }
    case "slot:destroyed": {
      const { divId } = event.payload;
      return { ...state, slots: state.slots.filter((slot) => slot.divId !== divId) };
    }
    case "vitals:metric":
      return { ...state, vitals: { ...state.vitals, [event.payload.name]: event.payload } };
    case "error":
      return { ...state, errors: [...state.errors, event.payload] };
  }
}

/** One line of detail for the event log. */
export function describeEvent(event: AdEvent): string {
  switch (event.type) {
    case "consent:changed":
      return event.payload.status;
    case "stage":
      return event.payload.stage;
    case "page:start":
      return `${event.payload.pageViewId} ${event.payload.page.siteId}/${event.payload.page.slug ?? event.payload.page.pageType}`;
    case "page:end":
      return event.payload.pageViewId;
    case "slot:lazy":
      return `${event.payload.divId} ${event.payload.phase}`;
    case "auction:start":
      return event.payload.divIds.join(", ");
    case "auction:end":
      return `${event.payload.divIds.join(", ")} in ${event.payload.result.durationMs} ms`;
    case "targeting:set":
      return `${event.payload.divId ?? "page"} ${formatKeyValues(event.payload.targeting).join(" ")}`;
    case "slot:skipped":
    case "refresh:skipped":
      return `${event.payload.divId} ${event.payload.reason}`;
    case "refresh:fired":
      return `${event.payload.divId} #${event.payload.count}`;
    case "vitals:metric":
      return `${event.payload.name} ${formatVital(event.payload.name, event.payload.value)}`;
    case "error":
      return `${event.payload.source}: ${event.payload.message}`;
    case "slot:defined":
    case "slot:requested":
    case "slot:rendered":
    case "slot:viewable":
    case "slot:destroyed":
      return event.payload.divId;
  }
}

export function formatKeyValues(targeting: KeyValues): string[] {
  return Object.entries(targeting).map(([key, value]) => `${key}=${typeof value === "string" ? value : value.join(",")}`);
}

/** CLS is a score; LCP and INP are milliseconds. */
export function formatVital(name: AdEventMap["vitals:metric"]["name"], value: number): string {
  return name === "CLS" ? value.toFixed(3) : `${Math.round(value)} ms`;
}
