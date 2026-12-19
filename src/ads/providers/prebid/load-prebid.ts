import type { PrebidJS } from "prebid.js/types.d.ts";

/** The part of pbjs the provider uses, so tests can supply a small double. */
export type Prebid = Pick<
  PrebidJS,
  "getAdserverTargetingForAdUnitCode" | "onEvent" | "processQueue" | "requestBids" | "setConfig"
>;

/** Where Prebid's debugging module persists its config between page loads. */
export const DEBUG_SESSION_KEY = "__pbjs_debugging__";

/**
 * Prebid restores a saved debugging session as soon as it is evaluated, which
 * would keep mocking bids (and fetch the debugging module from a CDN) on later
 * visits without ?adsmock=1. The URL flag is the only switch, so forget it first.
 */
function forgetDebugSession(): void {
  try {
    window.sessionStorage.removeItem(DEBUG_SESSION_KEY);
  } catch {
    // Storage is blocked, so there is no saved session either.
  }
}

export async function loadPrebid({ mockBids }: { mockBids: boolean }): Promise<Prebid> {
  forgetDebugSession();
  const { pbjs } = await import("./prebid-bundle");
  if (mockBids) await import("prebid.js/modules/debugging");
  return pbjs;
}
