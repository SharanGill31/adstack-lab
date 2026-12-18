import type { CSSProperties } from "react";
import { getSlotConfig } from "../config";
import { reservedHeights, slotDivId } from "../features/breakpoints";
import { AdSlotRegistrar } from "./AdProvider";

interface Props {
  siteId: string;
  /** Unique per page: the article slug, or "front". */
  pageKey: string;
  slot: string;
  className?: string;
}

/**
 * Server-rendered container that reserves the slot's tallest creative height
 * at each breakpoint (CSS custom properties read by .ad-slot in globals.css),
 * so nothing shifts when the ad loads. Hidden at breakpoints with no sizes.
 * Registers itself with the nearest AdProvider (no-op without one).
 */
export function AdSlot({ siteId, pageKey, slot: slotId, className }: Props) {
  const slot = getSlotConfig(slotId);
  if (!slot) throw new Error(`Unknown ad slot "${slotId}"`);

  const divId = slotDivId(siteId, pageKey, slotId);
  const h = reservedHeights(slot);
  const style = {
    "--ad-h-mobile": `${h.mobile}px`,
    "--ad-h-tablet": `${h.tablet}px`,
    "--ad-h-desktop": `${h.desktop}px`,
    "--ad-d-mobile": h.mobile ? "flex" : "none",
    "--ad-d-tablet": h.tablet ? "flex" : "none",
    "--ad-d-desktop": h.desktop ? "flex" : "none",
  } as CSSProperties;

  return (
    <div
      id={divId}
      className={className ? `ad-slot ${className}` : "ad-slot"}
      data-ad-slot={slotId}
      style={style}
    >
      <span className="ad-slot__label" aria-hidden="true">
        Advertisement
      </span>
      <AdSlotRegistrar slotId={slotId} divId={divId} />
    </div>
  );
}
