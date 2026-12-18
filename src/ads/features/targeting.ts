import type { KeyValues, PageContext, SiteConfig, SlotConfig } from "../core/types";

export const MAX_VALUE_LENGTH = 40;
export const MAX_TAGS = 10;

/** Lowercase, GAM-safe ([a-z0-9_.+-]), at most 40 characters. "" if nothing is left. */
export function sanitizeValue(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_.+-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, MAX_VALUE_LENGTH)
    .replace(/-$/, "");
}

function sanitizeKeyValues(kv: KeyValues): KeyValues {
  const out: KeyValues = {};
  for (const [key, value] of Object.entries(kv)) {
    if (Array.isArray(value)) {
      const values = [...new Set(value.map(sanitizeValue).filter(Boolean))];
      if (values.length > 0) out[key] = values;
    } else {
      const v = sanitizeValue(value);
      if (v) out[key] = v;
    }
  }
  return out;
}

/**
 * Page-level key-values. Order of precedence (later wins):
 * site static → section-specific (e.g. elections) → values derived from the page.
 */
export function buildPageTargeting(site: SiteConfig, page: PageContext): KeyValues {
  const derived: KeyValues = {
    site: page.siteId,
    section: page.section,
    pagetype: page.pageType,
  };
  if (page.slug) derived.slug = page.slug;
  if (page.tags.length > 0) derived.tags = page.tags.slice(0, MAX_TAGS);

  return sanitizeKeyValues({
    ...site.targeting.static,
    ...(site.targeting.sections?.[page.section] ?? {}),
    ...derived,
  });
}

/** Static slot-level key-values plus any extras (e.g. refresh count). */
export function buildSlotTargeting(slot: SlotConfig, extra: KeyValues = {}): KeyValues {
  return sanitizeKeyValues({ ...(slot.targeting ?? {}), ...extra });
}
