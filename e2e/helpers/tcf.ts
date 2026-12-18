import type { Page } from "@playwright/test";

export interface TCData {
  tcString: string;
  eventStatus: string;
  cmpStatus: string;
  gdprApplies: boolean;
  cmpId: number;
  purpose: { consents: Record<string, boolean>; legitimateInterests: Record<string, boolean> };
  vendor: { consents: Record<string, boolean> };
}

/** Calls window.__tcfapi in the page, as a vendor script would. */
export function tcfapi<T = TCData>(page: Page, command: "getTCData" | "ping"): Promise<T> {
  return page.evaluate(
    (cmd) =>
      new Promise<T>((resolve, reject) => {
        const api = (window as unknown as { __tcfapi?: (...a: unknown[]) => void }).__tcfapi;
        if (!api) return reject(new Error("__tcfapi is not installed"));
        api(cmd, 2, (data: T) => resolve(data));
      }),
    command,
  );
}

/** Wait until the CMP has been installed by the banner's effect. */
export async function waitForCmp(page: Page): Promise<void> {
  await page.waitForFunction(() => typeof (window as unknown as { __tcfapi?: unknown }).__tcfapi === "function");
}
