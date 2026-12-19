import { expect, test } from "@playwright/test";
import { isAdRequest, parseAdRequest } from "./helpers/network";

const SLUG = "northmere-council-election-date-set";

test("a slot in view refreshes after 30s with a new auction, and one out of view does not", async ({ page }) => {
  // The real 30s minimum applies: the browser clock is moved forward instead.
  await page.clock.install();
  const requests: Array<Record<string, string>> = [];
  page.on("request", (r) => {
    if (isAdRequest(r.url())) requests.push(...parseAdRequest(r.url()).slots.filter((s) => s.pos === "btf"));
  });

  await page.goto(`/daily-ledger/${SLUG}?adsmock=1`);
  await page.getByRole("button", { name: "Accept all" }).click();
  const slot = page.locator(`#ad-daily-ledger-${SLUG}-below-fold`);
  await slot.scrollIntoViewIfNeeded();
  await expect(slot.locator("iframe").first()).toBeVisible({ timeout: 20_000 });
  expect(requests).toHaveLength(1);
  expect(requests[0]).not.toHaveProperty("refresh");

  await page.clock.fastForward(20_000);
  await page.waitForTimeout(1_500); // longer than the 1s view rule: only the interval is missing
  expect(requests).toHaveLength(1);

  await page.clock.fastForward(10_000);
  await expect.poll(() => requests.length).toBe(2);
  expect(requests[1]).toMatchObject({ refresh: "1", hb_bidder: "appnexus" });
  expect(requests[1].hb_adid).not.toBe(requests[0].hb_adid);

  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(slot).not.toBeInViewport();
  await page.clock.fastForward(60_000);
  await page.waitForTimeout(1_500);
  expect(requests).toHaveLength(2);
});
