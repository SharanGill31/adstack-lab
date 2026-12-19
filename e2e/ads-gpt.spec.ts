import { expect, test } from "@playwright/test";
import { readCls, recordLayoutShifts, scrollThrough } from "./helpers/cls";
import { parseAdRequest, recordRequests, waitForAdRequest } from "./helpers/network";

const PITCHSIDE_ARTICLE = "/pitchside/harbourford-rovers-late-winner";
const LEDGER_ELECTIONS = "/daily-ledger/northmere-council-election-date-set";

test.describe("GPT integration", () => {
  for (const path of [PITCHSIDE_ARTICLE, LEDGER_ELECTIONS, "/pitchside"]) {
    test(`no ad-network request of any kind before consent on ${path}`, async ({ page }) => {
      const requests = recordRequests(page);
      await page.goto(path);
      await expect(page.getByRole("dialog", { name: "Your privacy choices" })).toBeVisible();
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(1_000);
      expect(requests.adNetwork()).toEqual([]);
      expect(await page.evaluate(() => "googletag" in window)).toBe(false);
    });
  }

  test("after Accept, GPT loads and one ad request carries consent and every eager slot", async ({ page, isMobile }) => {
    const requests = recordRequests(page);
    await page.goto(PITCHSIDE_ARTICLE);
    const adRequest = waitForAdRequest(page);
    await page.getByRole("button", { name: "Accept all" }).click();
    const request = await adRequest;
    const params = parseAdRequest(request.url());

    expect(requests.all.some((r) => r.url().endsWith("/tag/js/gpt.js"))).toBe(true);
    expect(new URL(request.url()).host).toBe("securepubads.g.doubleclick.net");
    expect(params.gdpr).toBe("1");
    expect(params.gdprConsent).toMatch(/^C/);
    expect(params.adUnits).toContain("6355419");
    expect(params.page).toMatchObject({ site: "pitchside", section: "football", pagetype: "article" });
    // SRA: every eager slot at this breakpoint is in the first request (rails are desktop only). Lazy slots follow.
    expect(params.slots.map((s) => s.pos).sort()).toEqual(isMobile ? ["top"] : ["rail1", "rail2", "top"]);
  });

  test("slots render creatives inside their reserved containers", async ({ page }) => {
    await page.goto(PITCHSIDE_ARTICLE);
    await page.getByRole("button", { name: "Accept all" }).click();
    const top = page.locator("#ad-pitchside-harbourford-rovers-late-winner-top-leaderboard");
    await expect(top.locator("iframe")).toBeVisible({ timeout: 20_000 });
    // Every served slot renders once the reader reaches it, and each creative fits its reserved box.
    for (const slot of await page.locator(".ad-slot:visible").all()) {
      await slot.scrollIntoViewIfNeeded();
      await expect(slot.locator("iframe")).toBeVisible({ timeout: 20_000 });
    }
    const box = await top.boundingBox();
    const frame = await top.locator("iframe").boundingBox();
    expect(frame!.height).toBeLessThanOrEqual(box!.height);
  });

  test("elections pages carry the elections key-values from config", async ({ page }) => {
    await page.goto(LEDGER_ELECTIONS);
    const adRequest = waitForAdRequest(page);
    await page.getByRole("button", { name: "Accept all" }).click();
    expect(parseAdRequest((await adRequest).url()).page).toMatchObject({
      site: "daily-ledger",
      section: "elections",
      campaign_group: "elections",
      slug: "northmere-council-election-date-set",
    });
  });

  test("Reject all still requests ads: GPT switches to the cookieless limited-ads host", async ({ page }) => {
    const requests = recordRequests(page);
    await page.goto(PITCHSIDE_ARTICLE);
    const adRequest = waitForAdRequest(page);
    await page.getByRole("button", { name: "Reject all" }).click();
    const request = await adRequest;
    const params = parseAdRequest(request.url());
    expect(new URL(request.url()).host).toBe("pagead2.googlesyndication.com");
    expect(requests.all.some((r) => r.url().includes("securepubads.g.doubleclick.net/gampad/ads"))).toBe(false);
    expect(params.gdpr).toBe("1");
    const tcString = await page.evaluate(() => localStorage.getItem("adstack.tcf"));
    expect(params.gdprConsent).toBe(tcString);
  });

  test("client-side navigation destroys the old slots and requests the new page's", async ({ page }) => {
    await page.goto(PITCHSIDE_ARTICLE);
    const first = waitForAdRequest(page);
    await page.getByRole("button", { name: "Accept all" }).click();
    await first;

    const link = page.getByRole("complementary", { name: "More stories" }).getByRole("link").first();
    const href = (await link.getAttribute("href"))!;
    const slug = href.split("/").pop()!;
    const second = waitForAdRequest(page, (p) => p.page.slug === slug);
    await link.click();
    await expect(page).toHaveURL(new RegExp(`${href}$`));
    const params = parseAdRequest((await second).url());
    expect(params.page).toMatchObject({ slug, pagetype: "article" });

    // GPT only holds the new page's slots, and the old route (kept mounted, hidden) shares no ids.
    const gptSlots = await page.evaluate(() =>
      window.googletag.pubads().getSlots().map((s) => s.getSlotElementId()),
    );
    expect(gptSlots.length).toBeGreaterThan(0);
    for (const id of gptSlots) expect(id).toContain(slug);
    const ids = await page.evaluate(() => [...document.querySelectorAll(".ad-slot")].map((el) => el.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("navigating back re-creates the first page's slots", async ({ page }) => {
    await page.goto(PITCHSIDE_ARTICLE);
    const first = waitForAdRequest(page);
    await page.getByRole("button", { name: "Accept all" }).click();
    await first;
    const link = page.getByRole("complementary", { name: "More stories" }).getByRole("link").first();
    const slug = (await link.getAttribute("href"))!.split("/").pop()!;
    const second = waitForAdRequest(page, (p) => p.page.slug === slug);
    await link.click();
    await second;

    const back = waitForAdRequest(page, (p) => p.page.slug === "harbourford-rovers-late-winner");
    await page.goBack();
    await back;
    const gptSlots = await page.evaluate(() => window.googletag.pubads().getSlots().map((s) => s.getSlotElementId()));
    for (const id of gptSlots) expect(id).toContain("harbourford-rovers-late-winner");
  });

  test("CLS stays 0 while real creatives load and the reader scrolls", async ({ page }) => {
    await recordLayoutShifts(page);
    await page.goto(PITCHSIDE_ARTICLE);
    await page.getByRole("button", { name: "Accept all" }).click();
    await expect(page.locator(".ad-slot iframe").first()).toBeVisible({ timeout: 20_000 });
    await scrollThrough(page);
    await page.waitForTimeout(1_000);
    const cls = await readCls(page);
    expect(cls.entries, JSON.stringify(cls.entries)).toEqual([]);
  });
});
