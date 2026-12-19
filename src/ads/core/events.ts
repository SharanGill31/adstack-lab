import type {
  AuctionResult,
  Breakpoint,
  ConsentState,
  KeyValues,
  PageContext,
  RenderInfo,
  Size,
  Unsubscribe,
} from "./types";

export type Stage = "awaiting-consent" | "loading-vendors" | "ready";

/** Every event the ad stack emits, with its payload. The debug panel reads only these. */
export interface AdEventMap {
  "consent:changed": ConsentState;
  stage: { stage: Stage };
  "page:start": { pageViewId: string; page: PageContext; targeting: KeyValues };
  "page:end": { pageViewId: string };
  "slot:defined": {
    divId: string;
    slotId: string;
    adUnitPath: string;
    sizes: Size[];
    breakpoint: Breakpoint;
    /** The slot's own key-values, e.g. pos. Later changes arrive as targeting:set. */
    targeting: KeyValues;
  };
  "slot:skipped": { divId: string; slotId: string; reason: string };
  "slot:lazy": { divId: string; phase: "fetch" | "render" };
  "auction:start": { bidder: string; divIds: string[]; timeoutMs: number };
  "auction:end": { bidder: string; divIds: string[]; result: AuctionResult; mocked: boolean };
  "targeting:set": { scope: "page" | "slot"; divId?: string; targeting: KeyValues };
  "slot:requested": RenderInfo;
  "slot:rendered": RenderInfo;
  "slot:viewable": RenderInfo;
  "refresh:fired": { divId: string; count: number };
  "refresh:skipped": { divId: string; reason: string };
  "slot:destroyed": { divId: string };
  "vitals:metric": { name: "LCP" | "CLS" | "INP"; value: number; rating: "good" | "needs-improvement" | "poor" };
  error: { source: string; message: string };
}

export type AdEventType = keyof AdEventMap;

/** A recorded event: discriminated on `type`, so `payload` narrows with it. */
export type AdEvent = {
  [K in AdEventType]: { type: K; payload: AdEventMap[K]; at: number };
}[AdEventType];

type Listener<K extends AdEventType> = (payload: AdEventMap[K], event: Extract<AdEvent, { type: K }>) => void;

export interface EventBusOptions {
  /** Clock for timestamps (injected; core never reads the clock directly). */
  now: () => number;
  /** How many past events history() keeps. */
  capacity?: number;
  /** Called when a listener throws; the bus itself never throws. */
  onListenerError?: (error: unknown, event: AdEvent) => void;
}

export class EventBus {
  private readonly listeners = new Map<AdEventType, Set<Listener<AdEventType>>>();
  private readonly anyListeners = new Set<(event: AdEvent) => void>();
  private readonly buffer: AdEvent[] = [];
  private readonly capacity: number;

  constructor(private readonly options: EventBusOptions) {
    this.capacity = options.capacity ?? 500;
  }

  on<K extends AdEventType>(type: K, listener: Listener<K>): Unsubscribe {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    const l = listener as unknown as Listener<AdEventType>;
    set.add(l);
    return () => set.delete(l);
  }

  /** Every event, in order. Used by the debug panel. */
  onAny(listener: (event: AdEvent) => void): Unsubscribe {
    this.anyListeners.add(listener);
    return () => this.anyListeners.delete(listener);
  }

  emit<K extends AdEventType>(type: K, payload: AdEventMap[K]): void {
    const event = { type, payload, at: this.options.now() } as AdEvent;
    this.buffer.push(event);
    if (this.buffer.length > this.capacity) this.buffer.shift();

    for (const listener of [...(this.listeners.get(type) ?? [])]) this.call(() => listener(payload, event), event);
    for (const listener of [...this.anyListeners]) this.call(() => listener(event), event);
  }

  /** Oldest first, at most `capacity` events, so a late subscriber can replay. */
  history(): readonly AdEvent[] {
    return [...this.buffer];
  }

  private call(fn: () => void, event: AdEvent) {
    try {
      fn();
    } catch (error) {
      this.options.onListenerError?.(error, event);
    }
  }
}
