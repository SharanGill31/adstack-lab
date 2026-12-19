import { expect, test } from "@playwright/test";
import { readCls, recordLayoutShifts, scrollThrough } from "./helpers/cls";

/** Front pages and articles of both publications. Playwright runs each on desktop and mobile. */
const PAGES = [
  "/daily-ledger",
  "/daily-ledger/northmere-council-election-date-set",
  "/pitchside",
  "/pitchside/harbourford-rovers-late-winner",
  "/pitchside/lowmere-open-tennis-draw",
];

for (const path of PAGES) {
  test(`CLS is 0 on ${path} before a consent choice, while slots are empty`, async ({ page }) => {
    await recordLayoutShifts(page);
    await page.goto(path);
    await expect(page.getByRole("dialog", { name: "Your privacy choices" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await scrollThrough(page);
    const cls = await readCls(page);
    expect(cls.entries, JSON.stringify(cls.entries)).toEqual([]);
  });

  test(`CLS is 0 on ${path} while every ad loads and the reader scrolls`, async ({ page }) => {
    await recordLayoutShifts(page);
    await page.goto(`${path}?adsmock=1`); // no effect on the gpt-only site
    await page.getByRole("button", { name: "Accept all" }).click();
    await expect(page.locator(".ad-slot iframe").first()).toBeVisible({ timeout: 20_000 });
    await scrollThrough(page);

    // Lazy slots included: a 0 means little if the ads never arrived.
    const slots = await page.locator(".ad-slot:visible").count();
    expect(slots).toBeGreaterThan(1);
    await expect(page.locator(".ad-slot:visible").filter({ has: page.locator("iframe") })).toHaveCount(slots, { timeout: 20_000 });
    await page.waitForTimeout(1_000); // creatives resize themselves after they load

    const cls = await readCls(page);
    expect(cls.entries, JSON.stringify(cls.entries)).toEqual([]);
  });
}
