/// <reference types="google-publisher-tag" />
import type {
  AdServer,
  AdServerEventType,
  KeyValues,
  RenderInfo,
  ResolvedSlot,
  Size,
  Unsubscribe,
} from "../../core/types";

export const GPT_URL = "https://securepubads.g.doubleclick.net/tag/js/gpt.js";

export interface GptAdServerOptions {
  /** Injects the GPT script. Replaced in unit tests. */
  loadScript?: (url: string) => Promise<void>;
  /** Where googletag lives. Default: window. */
  global?: { googletag?: typeof googletag };
}

function injectScript(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${url}"]`);
    if (existing) return resolve();
    const script = document.createElement("script");
    script.src = url;
    script.async = true;
    script.crossOrigin = "anonymous";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`failed to load ${url}`));
    document.head.appendChild(script);
  });
}

type Listener = (e: { type: AdServerEventType; info: RenderInfo }) => void;

/**
 * AdServer backed by Google Publisher Tag. Initial load is disabled, so slots
 * are only requested by refresh(), after header-bidding targeting is set.
 */
export class GptAdServer implements AdServer {
  readonly name = "gpt";
  private loading: Promise<void> | undefined;
  private readonly slots = new Map<string, googletag.Slot>();
  private readonly listeners = new Set<Listener>();
  private pageKeys: string[] = [];
  private readonly loadScript: (url: string) => Promise<void>;
  private readonly global: { googletag?: typeof googletag };

  constructor(options: GptAdServerOptions = {}) {
    this.loadScript = options.loadScript ?? injectScript;
    this.global = options.global ?? (window as unknown as { googletag?: typeof googletag });
  }

  /**
   * limitedAds is not passed to GPT: with an IAB TCF CMP, GPT derives limited
   * ads from the TC string itself. The manual setPrivacySettings({ limitedAds })
   * call is only for publishers without a CMP, and is ignored (with a console
   * warning) when GPT is loaded from the standard URL.
   */
  load(): Promise<void> {
    this.loading ??= this.init();
    return this.loading;
  }

  setPageTargeting(kv: KeyValues): void {
    this.run((gt) => {
      const pubads = gt.pubads();
      for (const key of this.pageKeys) pubads.clearTargeting(key);
      for (const [key, value] of Object.entries(kv)) pubads.setTargeting(key, value);
      this.pageKeys = Object.keys(kv);
    });
  }

  defineSlot(slot: ResolvedSlot): void {
    this.run((gt) => {
      // A slot left over on the same div (e.g. a route shown again) is replaced.
      const stale = this.slots.get(slot.divId);
      if (stale) gt.destroySlots([stale]);

      const allSizes = uniqueSizes(slot.sizeMapping.flatMap((m) => m.sizes));
      const gptSlot = gt.defineSlot(slot.adUnitPath, allSizes as googletag.MultiSize, slot.divId);
      if (!gptSlot) return;

      const mapping = gt.sizeMapping();
      for (const { minWidth, sizes } of slot.sizeMapping) {
        mapping.addSize([minWidth, 0], sizes as googletag.MultiSize);
      }
      gptSlot.defineSizeMapping(mapping.build() ?? []);
      for (const [key, value] of Object.entries(slot.targeting)) gptSlot.setTargeting(key, value);
      gptSlot.addService(gt.pubads());
      this.slots.set(slot.divId, gptSlot);
    });
  }

  setSlotTargeting(divId: string, kv: KeyValues, opts?: { clearPrefix?: string }): void {
    this.run(() => {
      const slot = this.slots.get(divId);
      if (!slot) return;
      if (opts?.clearPrefix) {
        for (const key of slot.getTargetingKeys()) if (key.startsWith(opts.clearPrefix)) slot.clearTargeting(key);
      }
      for (const [key, value] of Object.entries(kv)) slot.setTargeting(key, value);
    });
  }

  display(divId: string): void {
    this.run((gt) => {
      if (this.slots.has(divId)) gt.display(divId);
    });
  }

  refresh(divIds: string[]): void {
    this.run((gt) => {
      const slots = divIds.map((id) => this.slots.get(id)).filter((s): s is googletag.Slot => !!s);
      if (slots.length > 0) gt.pubads().refresh(slots);
    });
  }

  destroySlots(divIds: string[]): void {
    this.run((gt) => {
      const slots = divIds.map((id) => this.slots.get(id)).filter((s): s is googletag.Slot => !!s);
      for (const id of divIds) this.slots.delete(id);
      if (slots.length > 0) gt.destroySlots(slots);
    });
  }

  onEvent(cb: Listener): Unsubscribe {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private async init(): Promise<void> {
    const g = this.global;
    g.googletag = g.googletag ?? ({ cmd: [] } as unknown as typeof googletag);
    const ready = new Promise<void>((resolve) => {
      g.googletag!.cmd.push(() => {
        const gt = g.googletag!;
        const pubads = gt.pubads();
        pubads.disableInitialLoad();
        pubads.enableSingleRequest();
        pubads.addEventListener("slotRequested", (e) => this.emit("requested", { divId: e.slot.getSlotElementId(), isEmpty: false }));
        pubads.addEventListener("slotRenderEnded", (e) =>
          this.emit("rendered", {
            divId: e.slot.getSlotElementId(),
            isEmpty: e.isEmpty,
            size: Array.isArray(e.size) ? (e.size as unknown as Size) : undefined,
            lineItemId: e.lineItemId,
            creativeId: e.creativeId,
          }),
        );
        pubads.addEventListener("impressionViewable", (e) => this.emit("viewable", { divId: e.slot.getSlotElementId(), isEmpty: false }));
        gt.enableServices();
        resolve();
      });
    });
    await this.loadScript(GPT_URL);
    await ready;
  }

  /** GPT commands go through googletag.cmd so they are safe before and after gpt.js loads. */
  private run(fn: (gt: typeof googletag) => void): void {
    const gt = this.global.googletag;
    if (!gt) return; // load() was never called: nothing to do
    gt.cmd.push(() => fn(this.global.googletag!));
  }

  private emit(type: AdServerEventType, info: RenderInfo): void {
    for (const cb of [...this.listeners]) cb({ type, info });
  }
}

function uniqueSizes(sizes: Size[]): Size[] {
  const seen = new Set<string>();
  return sizes.filter(([w, h]) => {
    const key = `${w}x${h}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
