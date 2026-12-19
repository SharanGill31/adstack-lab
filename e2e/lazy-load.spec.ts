import { expect, test, type Page } from "@playwright/test";
import { isAdRequest, parseAdRequest, waitForAdRequest } from "./helpers/network";

const SLUG = "northmere-council-election-date-set";
const BELOW_FOLD = `ad-daily-ledger-${SLUG}-below-fold`;
// The slot's GPID in an AppNexus request: the ad unit path, plus the div id when slots share the path.
const BELOW_FOLD_GPID = /"\/6355419\/Travel\/Europe(#[^"]*below-fold)?"/;

/** Scroll so the slot's top edge is `pct` of the viewport height below the fold. */
function scrollToDistance(page: Page, divId: string, pct: number) {
  return page.evaluate(
    ([id, distance]) => {
      const top = document.getElementById(id)!.getBoundingClientRect().top + window.scrollY;
      window.scrollTo(0, top - window.innerHeight * (1 + distance / 100));
    },
    [divId, pct] as const,
  );
}

test("a below-fold slot bids at its fetch margin and requests its ad at its render margin", async ({ page }) => {
  // Margins are relative to the viewport, so a short one puts the slot well out of range on load.
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 300 });
  const bids: string[] = [];
  await page.route(/^https:\/\/ib\.adnxs\.com\/ut\/v3\/prebid/, async (route) => {
    bids.push(route.request().postData() ?? "");
    await route.fulfill({
      json: { version: "3.0.0", tags: [] },
      headers: { "access-control-allow-origin": new URL(page.url()).origin, "access-control-allow-credentials": "true" },
    });
  });
  const requested: string[] = [];
  page.on("request", (r) => {
    if (isAdRequest(r.url())) requested.push(...parseAdRequest(r.url()).slots.map((s) => s.pos));
  });
  const bidsForSlot = () => bids.filter((body) => BELOW_FOLD_GPID.test(body)).length;

  await page.goto(`/daily-ledger/${SLUG}`);
  const distancePct = await page.evaluate(
    (id) => (document.getElementById(id)!.getBoundingClientRect().top / window.innerHeight - 1) * 100,
    BELOW_FOLD,
  );
  expect(distancePct, "the slot must start outside its 150% fetch margin").toBeGreaterThan(200);

  const first = waitForAdRequest(page);
  await page.getByRole("button", { name: "Accept all" }).click();
  await first;
  await page.waitForTimeout(1_000);
  expect(bidsForSlot()).toBe(0);
  expect(requested).toContain("top");
  expect(requested).not.toContain("btf");

  // Between the margins (fetch 150, render 50): an auction, but no ad request yet.
  await scrollToDistance(page, BELOW_FOLD, 100);
  await expect.poll(bidsForSlot).toBe(1);
  await page.waitForTimeout(1_000);
  expect(requested).not.toContain("btf");

  await scrollToDistance(page, BELOW_FOLD, 25);
  await expect.poll(() => requested.filter((pos) => pos === "btf").length).toBe(1);
  expect(bidsForSlot()).toBe(1);
});
