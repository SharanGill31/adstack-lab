/**
 * Composition root: the one module that creates concrete providers.
 * Session-level singletons, created on first use in the browser and kept
 * across client-side navigations. Core and features never import this.
 */
import { createBrowserEnv } from "./browser-env";
import { IabTcfConsent } from "./consent/iab-tcf/iab-tcf-consent";
import { adConfig, getSiteConfig } from "./config";
import { AdManager } from "./core/ad-manager";
import { EventBus } from "./core/events";
import type { AdEnv, AdServer, ConsentProvider, HeaderBidder, PageContext, SiteConfig } from "./core/types";
import { GptAdServer } from "./providers/gpt/gpt-ad-server";
import { PrebidHeaderBidder } from "./providers/prebid/prebid-header-bidder";

export interface AdFlags {
  /** ?adsdebug=1: show the debug panel. */
  debug: boolean;
  /** ?adsmock=1: inject mocked Prebid bids (debugging module). */
  mockBids: boolean;
}

export interface AdRuntime {
  bus: EventBus;
  consent: ConsentProvider;
  adServer: AdServer;
  env: AdEnv;
  flags: AdFlags;
  /** One AdManager per page view. */
  createManager(page: PageContext): AdManager;
}

let runtime: AdRuntime | undefined;

function readFlags(): AdFlags {
  const params = new URLSearchParams(window.location.search);
  return { debug: params.get("adsdebug") === "1", mockBids: params.get("adsmock") === "1" };
}

/** The only place the site mode is read: it decides whether a header bidder takes part. */
function headerBidderFor(site: SiteConfig, prebid: HeaderBidder): HeaderBidder | null {
  switch (site.mode) {
    case "prebid+gpt":
      return prebid;
    case "gpt-only":
      return null;
  }
}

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
  const adServer = new GptAdServer();
  const prebid = new PrebidHeaderBidder(); // loads nothing until a prebid+gpt page has a consent decision
  const env = createBrowserEnv();
  const flags = readFlags();

  runtime = {
    bus,
    consent,
    adServer,
    env,
    flags,
    createManager(page) {
      const pageSite = getSiteConfig(page.siteId);
      if (!pageSite) throw new Error(`Unknown site "${page.siteId}"`);
      return new AdManager({
        site: pageSite,
        page,
        consent,
        adServer,
        headerBidder: headerBidderFor(pageSite, prebid),
        bus,
        env,
        breakpoints: adConfig.breakpoints,
        slotCatalog: adConfig.slots,
        flags: { mockBids: flags.mockBids },
      });
    },
  };
  return runtime;
}
