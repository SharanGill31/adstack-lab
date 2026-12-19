import { expect, test, type Page } from "@playwright/test";
import { parseAdRequest, recordRequests, waitForAdRequest } from "./helpers/network";

const LEDGER_ARTICLE = "/daily-ledger/northmere-council-election-date-set";
const PITCHSIDE_ARTICLE = "/pitchside/harbourford-rovers-late-winner";
const BID_ENDPOINT = /^https:\/\/ib\.adnxs\.com\/ut\/v3\/prebid/;

const prebidLoaded = (page: Page) => page.evaluate(() => "pbjs" in window);

/** Answer AppNexus bid requests with "no bid", and record their bodies. */
async function stubAppNexus(page: Page) {
  const bodies: string[] = [];
  await page.route(BID_ENDPOINT, async (route) => {
    bodies.push(route.request().postData() ?? "");
    await route.fulfill({
      json: { version: "3.0.0", tags: [] },
      headers: { "access-control-allow-origin": new URL(page.url()).origin, "access-control-allow-credentials": "true" },
    });
  });
  return bodies;
}

test.describe("Prebid integration", () => {
  test("Prebid does not load and no bid is requested before the consent decision", async ({ page }) => {
    const requests = recordRequests(page);
    const bids = await stubAppNexus(page);
    await page.goto(`${LEDGER_ARTICLE}?adsmock=1`);
    await expect(page.getByRole("dialog", { name: "Your privacy choices" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1_000);
    expect(await prebidLoaded(page)).toBe(false);
    expect(bids).toEqual([]);
    expect(requests.adNetwork()).toEqual([]);
  });

  test("after Accept, mocked bids reach GAM as hb_ key-values on every slot", async ({ page }) => {
    const bids = await stubAppNexus(page);
    await page.goto(`${LEDGER_ARTICLE}?adsmock=1`);
    const adRequest = waitForAdRequest(page);
    await page.getByRole("button", { name: "Accept all" }).click();
    const { slots } = parseAdRequest((await adRequest).url());

    // Mocked CPMs (providers/prebid/mock-bids.ts) rounded down by the custom buckets.
    const priceBySize: Record<string, string> = { "320x50": "1.05", "300x250": "1.20", "728x90": "2.35", "300x600": "7.70" };
    expect(slots.length).toBeGreaterThan(0);
    for (const slot of slots) {
      expect(slot).toMatchObject({ hb_bidder: "appnexus", hb_adid: expect.stringMatching(/.+/) });
      expect(slot.hb_pb).toBe(priceBySize[slot.hb_size]);
    }
    expect(bids).toEqual([]); // mocked: AppNexus is never contacted
  });

  test("without the mock flag, AppNexus gets a bid request carrying the TC string", async ({ page }) => {
    const bids = await stubAppNexus(page);
    await page.goto(LEDGER_ARTICLE);
    const adRequest = waitForAdRequest(page);
    await page.getByRole("button", { name: "Accept all" }).click();
    const { slots } = parseAdRequest((await adRequest).url());

    expect(bids.length).toBeGreaterThan(0);
    const tcString = await page.evaluate(() => localStorage.getItem("adstack.tcf"));
    expect(bids[0]).toContain(tcString);
    expect(bids[0]).toContain("13144370");
    for (const slot of slots) expect(slot).not.toHaveProperty("hb_pb"); // no bid, and GPT still asks
  });

  for (const query of ["", "?adsmock=1"]) {
    test(`Reject all blocks bidding${query && " (mocked)"}, and GPT still requests limited ads`, async ({ page }) => {
      const bids = await stubAppNexus(page);
      await page.goto(`${LEDGER_ARTICLE}${query}`);
      const adRequest = waitForAdRequest(page);
      await page.getByRole("button", { name: "Reject all" }).click();
      const request = await adRequest;

      expect(await prebidLoaded(page)).toBe(true); // it ran, and was blocked by TCF enforcement
      expect(new URL(request.url()).host).toBe("pagead2.googlesyndication.com");
      for (const slot of parseAdRequest(request.url()).slots) {
        expect(Object.keys(slot).filter((key) => key.startsWith("hb_"))).toEqual([]);
      }
      expect(bids).toEqual([]);
    });
  }

  test("mocked bids do not leak into a later visit without the flag", async ({ page }) => {
    const bids = await stubAppNexus(page);
    await page.goto(`${LEDGER_ARTICLE}?adsmock=1`);
    const first = waitForAdRequest(page);
    await page.getByRole("button", { name: "Accept all" }).click();
    await first;
    expect(bids).toEqual([]);

    // Match the new page: lazy slots on the first one may still be requesting ads.
    const second = waitForAdRequest(page, (p) => p.page.pagetype === "front");
    await page.goto("/daily-ledger");
    const { slots } = parseAdRequest((await second).url());
    expect(bids.length).toBeGreaterThan(0);
    for (const slot of slots) expect(slot).not.toHaveProperty("hb_pb");
  });

  test("gpt-only sites never load Prebid", async ({ page }) => {
    await page.goto(`${PITCHSIDE_ARTICLE}?adsmock=1`);
    const adRequest = waitForAdRequest(page);
    await page.getByRole("button", { name: "Accept all" }).click();
    await adRequest;
    expect(await prebidLoaded(page)).toBe(false);
  });
});
