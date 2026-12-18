import type { BreakpointConfig } from "../core/types";

/** Must match the media queries for .ad-slot in src/app/globals.css. */
export const breakpoints: BreakpointConfig[] = [
  { name: "mobile", minWidth: 0 },
  { name: "tablet", minWidth: 768 },
  { name: "desktop", minWidth: 1024 },
];
