import type { Page } from "@playwright/test";

declare global {
  interface Window {
    __cls?: { value: number; entries: Array<{ value: number; sources: string[] }> };
  }
}

/** Start recording layout shifts before any page script runs. */
export async function recordLayoutShifts(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const record = { value: 0, entries: [] as Array<{ value: number; sources: string[] }> };
    window.__cls = record;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as Array<PerformanceEntry & {
        value: number;
        hadRecentInput: boolean;
        sources?: Array<{ node?: Node | null }>;
      }>) {
        if (entry.hadRecentInput) continue;
        record.value += entry.value;
        record.entries.push({
          value: entry.value,
          sources: (entry.sources ?? []).map((s) => {
            const el = s.node as Element | null | undefined;
            return el?.id ? `#${el.id}` : (el?.nodeName ?? "?");
          }),
        });
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
}

/** Scroll to the bottom in steps, as a reader would, then back to the top. */
export async function scrollThrough(page: Page): Promise<void> {
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  const step = await page.evaluate(() => Math.floor(window.innerHeight * 0.8));
  for (let y = 0; y <= height; y += step) {
    await page.mouse.wheel(0, step);
    await page.waitForTimeout(100);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
}

export async function readCls(page: Page) {
  return page.evaluate(() => window.__cls!);
}
