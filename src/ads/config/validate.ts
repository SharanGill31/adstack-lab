import {
  BREAKPOINTS,
  SITE_MODES,
  type AdConfig,
  type BreakpointConfig,
  type KeyValues,
  type PrebidSiteConfig,
  type SiteConfig,
  type SlotConfig,
} from "../core/types";

/** Hard rules from the product brief and GAM/IAB limits. */
export const LIMITS = {
  minRefreshIntervalMs: 30_000,
  minViewDurationMs: 1_000,
  maxTargetingKeyLength: 20,
  maxTargetingValueLength: 40,
  minBidderTimeoutMs: 100,
  maxBidderTimeoutMs: 5_000,
  minCmpId: 2,
  maxCmpId: 4095,
} as const;

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const TARGETING_KEY = new RegExp(`^[a-z][a-z0-9_]{0,${LIMITS.maxTargetingKeyLength - 1}}$`);
const TARGETING_VALUE = new RegExp(`^[a-z0-9_.+-]{1,${LIMITS.maxTargetingValueLength}}$`);
const AD_UNIT_PATH = /^\/\d+(\/[A-Za-z0-9_.-]+)+$/;
const COUNTRY = /^[A-Z]{2}$/;

export class AdConfigError extends Error {
  constructor(readonly errors: string[]) {
    super(`Invalid ad config:\n- ${errors.join("\n- ")}`);
    this.name = "AdConfigError";
  }
}

const isPositiveInt = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0;
const isFiniteNumber = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

function checkTargeting(kv: KeyValues | undefined, where: string, errors: string[]) {
  for (const [key, value] of Object.entries(kv ?? {})) {
    if (!TARGETING_KEY.test(key)) errors.push(`${where}: targeting key "${key}" must match ${TARGETING_KEY}`);
    const values = Array.isArray(value) ? value : [value];
    if (values.length === 0) errors.push(`${where}: targeting key "${key}" has no values`);
    for (const v of values) {
      if (!TARGETING_VALUE.test(v)) errors.push(`${where}: targeting value "${v}" for "${key}" must match ${TARGETING_VALUE}`);
    }
  }
}

export function validateBreakpoints(bps: BreakpointConfig[]): string[] {
  const errors: string[] = [];
  const names = bps.map((b) => b.name);
  if (names.join() !== BREAKPOINTS.join()) {
    errors.push(`breakpoints must be exactly [${BREAKPOINTS.join(", ")}] in order, got [${names.join(", ")}]`);
  }
  if (bps[0] && bps[0].minWidth !== 0) errors.push("breakpoints: the first breakpoint must start at minWidth 0");
  for (let i = 1; i < bps.length; i++) {
    if (!(bps[i].minWidth > bps[i - 1].minWidth)) {
      errors.push(`breakpoints: "${bps[i].name}" minWidth must be greater than "${bps[i - 1].name}"`);
    }
  }
  return errors;
}

export function validateSlot(slot: SlotConfig): string[] {
  const errors: string[] = [];
  const where = `slot "${slot.id}"`;
  if (!ID.test(slot.id)) errors.push(`${where}: id must be kebab-case`);

  const served = Object.entries(slot.sizes).filter(([, sizes]) => sizes && sizes.length > 0);
  if (served.length === 0) errors.push(`${where}: needs sizes for at least one breakpoint`);
  for (const [bp, sizes] of Object.entries(slot.sizes)) {
    if (!(BREAKPOINTS as readonly string[]).includes(bp)) errors.push(`${where}: unknown breakpoint "${bp}"`);
    for (const size of sizes ?? []) {
      if (!isPositiveInt(size[0]) || !isPositiveInt(size[1])) {
        errors.push(`${where}: size [${size.join(", ")}] at ${bp} must be positive integers`);
      }
    }
  }

  if (slot.lazy) {
    const { fetchMarginPct: fetch, renderMarginPct: render } = slot.lazy;
    if (!isFiniteNumber(fetch) || !isFiniteNumber(render) || render < 0) {
      errors.push(`${where}: lazy margins must be finite numbers >= 0`);
    } else if (fetch < render) {
      errors.push(`${where}: lazy fetchMarginPct (${fetch}) must be >= renderMarginPct (${render})`);
    }
  }

  if (slot.refresh) {
    const r = slot.refresh;
    if (!isFiniteNumber(r.minIntervalMs) || r.minIntervalMs < LIMITS.minRefreshIntervalMs) {
      errors.push(`${where}: refresh minIntervalMs must be >= ${LIMITS.minRefreshIntervalMs}`);
    }
    if (!isPositiveInt(r.maxRefreshes)) errors.push(`${where}: refresh maxRefreshes must be a positive integer`);
    if (!isFiniteNumber(r.viewThreshold) || r.viewThreshold <= 0 || r.viewThreshold > 1) {
      errors.push(`${where}: refresh viewThreshold must be in (0, 1]`);
    }
    if (!isFiniteNumber(r.viewDurationMs) || r.viewDurationMs < LIMITS.minViewDurationMs) {
      errors.push(`${where}: refresh viewDurationMs must be >= ${LIMITS.minViewDurationMs}`);
    }
  }

  checkTargeting(slot.targeting, where, errors);
  return errors;
}

function validatePrebid(prebid: PrebidSiteConfig, site: SiteConfig, bidderCatalog: BidderCatalog): string[] {
  const errors: string[] = [];
  const where = `site "${site.id}" prebid`;
  if (
    !Number.isInteger(prebid.timeoutMs) ||
    prebid.timeoutMs < LIMITS.minBidderTimeoutMs ||
    prebid.timeoutMs > LIMITS.maxBidderTimeoutMs
  ) {
    errors.push(`${where}: timeoutMs must be an integer in [${LIMITS.minBidderTimeoutMs}, ${LIMITS.maxBidderTimeoutMs}]`);
  }
  if (prebid.bidders.length === 0) errors.push(`${where}: needs at least one bidder`);
  for (const ref of prebid.bidders) {
    const spec = bidderCatalog[ref.bidder];
    if (!spec) {
      errors.push(`${where}: unknown bidder "${ref.bidder}"`);
      continue;
    }
    for (const param of spec.requiredParams) {
      if (!(param in ref.params)) errors.push(`${where}: bidder "${ref.bidder}" is missing param "${param}"`);
    }
    for (const slotId of ref.slots ?? []) {
      if (!site.slots.includes(slotId)) errors.push(`${where}: bidder "${ref.bidder}" references slot "${slotId}" not on the site`);
    }
  }
  if (prebid.priceGranularity.length === 0) errors.push(`${where}: priceGranularity needs at least one bucket`);
  let previousMax = 0;
  for (const bucket of prebid.priceGranularity) {
    if (!(bucket.max > previousMax)) errors.push(`${where}: priceGranularity buckets must have ascending max`);
    if (!(bucket.increment > 0)) errors.push(`${where}: priceGranularity increment must be > 0`);
    previousMax = bucket.max;
  }
  if (!isFiniteNumber(prebid.floorUsd) || prebid.floorUsd < 0) errors.push(`${where}: floorUsd must be >= 0`);
  return errors;
}

export type BidderCatalog = Record<string, { requiredParams: string[] }>;

export function validateSite(site: SiteConfig, slotCatalog: SlotConfig[], bidderCatalog: BidderCatalog): string[] {
  const errors: string[] = [];
  const where = `site "${site.id}"`;
  if (!ID.test(site.id)) errors.push(`${where}: id must be kebab-case`);
  if (!(SITE_MODES as readonly string[]).includes(site.mode)) errors.push(`${where}: unknown mode "${site.mode}"`);

  if (site.slots.length === 0) errors.push(`${where}: needs at least one slot`);
  if (new Set(site.slots).size !== site.slots.length) errors.push(`${where}: duplicate slot ids`);
  const known = new Set(slotCatalog.map((s) => s.id));
  for (const slotId of site.slots) {
    if (!known.has(slotId)) errors.push(`${where}: unknown slot "${slotId}"`);
    const path = site.adUnitPaths[slotId];
    if (!path) errors.push(`${where}: missing adUnitPath for slot "${slotId}"`);
    else if (!AD_UNIT_PATH.test(path)) errors.push(`${where}: adUnitPath "${path}" must look like /<network>/<unit>[/...]`);
  }
  for (const slotId of Object.keys(site.adUnitPaths)) {
    if (!site.slots.includes(slotId)) errors.push(`${where}: adUnitPath for "${slotId}", which is not in slots`);
  }

  checkTargeting(site.targeting.static, `${where} static`, errors);
  for (const [section, kv] of Object.entries(site.targeting.sections ?? {})) {
    if (!ID.test(section)) errors.push(`${where}: section id "${section}" must be kebab-case`);
    checkTargeting(kv, `${where} section "${section}"`, errors);
  }

  if (site.mode === "prebid+gpt" && !site.prebid) errors.push(`${where}: mode "prebid+gpt" requires a prebid block`);
  if (site.prebid) errors.push(...validatePrebid(site.prebid, site, bidderCatalog));

  const c = site.consent;
  if (!Number.isInteger(c.cmpId) || c.cmpId < LIMITS.minCmpId || c.cmpId > LIMITS.maxCmpId) {
    errors.push(`${where}: consent cmpId must be an integer in [${LIMITS.minCmpId}, ${LIMITS.maxCmpId}]`);
  }
  if (!isPositiveInt(c.cmpVersion)) errors.push(`${where}: consent cmpVersion must be a positive integer`);
  if (!COUNTRY.test(c.publisherCC)) errors.push(`${where}: consent publisherCC must be two upper-case letters`);
  return errors;
}

/** Returns every problem found; an empty array means the config is valid. */
export function validateAdConfig(config: AdConfig, bidderCatalog: BidderCatalog): string[] {
  const errors = [...validateBreakpoints(config.breakpoints)];

  const slotIds = config.slots.map((s) => s.id);
  for (const id of slotIds.filter((id, i) => slotIds.indexOf(id) !== i)) errors.push(`duplicate slot id "${id}"`);
  for (const slot of config.slots) errors.push(...validateSlot(slot));

  const siteIds = config.sites.map((s) => s.id);
  for (const id of siteIds.filter((id, i) => siteIds.indexOf(id) !== i)) errors.push(`duplicate site id "${id}"`);
  for (const site of config.sites) errors.push(...validateSite(site, config.slots, bidderCatalog));

  return errors;
}

export function assertValidAdConfig(config: AdConfig, bidderCatalog: BidderCatalog): void {
  const errors = validateAdConfig(config, bidderCatalog);
  if (errors.length > 0) throw new AdConfigError(errors);
}
