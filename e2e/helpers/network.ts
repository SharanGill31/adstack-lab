import type { Page, Request } from "@playwright/test";

/** Hosts that only an ad stack would contact. */
export const AD_NETWORK = /doubleclick\.net|googlesyndication\.com|googletagservices\.com|adnxs\.com|adsrvr\.org|amazon-adsystem\.com/;

/** Records every request; read it later or wait for specific ones. */
export function recordRequests(page: Page) {
  const all: Request[] = [];
  page.on("request", (r) => all.push(r));
  return {
    all,
    adNetwork: () => all.filter((r) => AD_NETWORK.test(r.url())).map((r) => r.url()),
    adRequests: () => all.filter((r) => isAdRequest(r.url())),
  };
}

/**
 * A GAM ad request. With consent GPT uses securepubads.g.doubleclick.net; without
 * consent for storage (TCF purpose 1) it switches to the cookieless limited-ads
 * host pagead2.googlesyndication.com on its own.
 */
export const isAdRequest = (url: string) =>
  /^https:\/\/(securepubads\.g\.doubleclick\.net|pagead2\.googlesyndication\.com)\/gampad\/ads/.test(url);

/** Wait for the next GAM ad request, optionally one matching a predicate on its parsed params. */
export function waitForAdRequest(page: Page, match: (p: AdRequestParams) => boolean = () => true) {
  return page.waitForRequest((r) => isAdRequest(r.url()) && match(parseAdRequest(r.url())), { timeout: 20_000 });
}

export interface AdRequestParams {
  gdpr: string | null;
  gdprConsent: string | null;
  /** Page-level key-values. */
  page: Record<string, string>;
  /** Slot-level key-values, one entry per slot in the request (SRA). */
  slots: Array<Record<string, string>>;
  adUnits: string;
}

/** GAM sends page KVs in cust_params and per-slot KVs in prev_scp ("|" between slots). */
export function parseAdRequest(url: string): AdRequestParams {
  const q = new URL(url).searchParams;
  const kv = (s: string | null) => Object.fromEntries(new URLSearchParams(s ?? ""));
  return {
    gdpr: q.get("gdpr"),
    gdprConsent: q.get("gdpr_consent"),
    page: kv(q.get("cust_params")),
    slots: (q.get("prev_scp") ?? "").split("|").map(kv),
    adUnits: q.get("iu_parts") ?? "",
  };
}
