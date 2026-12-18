/**
 * Composition root: the one module that creates concrete providers.
 * Session-level singletons, created on first use in the browser and kept
 * across client-side navigations. Core and features never import this.
 */
import { IabTcfConsent } from "./consent/iab-tcf/iab-tcf-consent";
import { getSiteConfig } from "./config";
import { EventBus } from "./core/events";
import type { ConsentProvider } from "./core/types";

export interface AdRuntime {
  bus: EventBus;
  consent: ConsentProvider;
}

let runtime: AdRuntime | undefined;

export function getAdRuntime(siteId: string): AdRuntime {
  if (runtime) return runtime;
  if (typeof window === "undefined") throw new Error("The ad runtime is browser-only");

  const site = getSiteConfig(siteId);
  if (!site) throw new Error(`Unknown site "${siteId}"`);

  const bus = new EventBus({
    now: () => performance.now(),
    onListenerError: (error, event) => console.error(`[ads] listener for "${event.type}" threw`, error),
  });
  // Every site shares one consent config (checked in config tests): one CMP per origin.
  const consent = new IabTcfConsent(site.consent);
  consent.onChange((state) => bus.emit("consent:changed", state));

  runtime = { bus, consent };
  return runtime;
}
