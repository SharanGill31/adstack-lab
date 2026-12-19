import { expect, test } from "@playwright/test";

const ARTICLE = "/daily-ledger/northmere-council-election-date-set";
const id = (slot: string, page = "northmere-council-election-date-set") => `#ad-daily-ledger-${page}-${slot}`;

test.describe("reserved ad slots", () => {
  test("article reserves every slot's height at this viewport", async ({ page, isMobile }) => {
    await page.goto(ARTICLE);
    const height = async (slot: string) => (await page.locator(id(slot)).boundingBox())?.height ?? 0;

    if (isMobile) {
      expect(await height("top-leaderboard")).toBe(50);
      await expect(page.locator(id("rail-mpu"))).toBeHidden();
      await expect(page.locator(id("rail-halfpage"))).toBeHidden();
      expect(await height("below-fold")).toBe(250);
    } else {
      expect(await height("top-leaderboard")).toBe(90);
      expect(await height("rail-mpu")).toBe(250);
      expect(await height("rail-halfpage")).toBe(600);
      expect(await height("below-fold")).toBe(90);
    }
    expect(await height("in-article")).toBe(250);
  });

  test("in-article slot sits after paragraph 3", async ({ page }) => {
    await page.goto(ARTICLE);
    const previous = await page
      .locator(id("in-article"))
      .evaluate((el) => [...el.parentElement!.children].slice(0, [...el.parentElement!.children].indexOf(el)).length);
    expect(previous).toBe(3);
  });

  test("slots are in the server HTML before any script runs", async ({ page }) => {
    await page.context().route("**/*.js", (route) => route.abort());
    await page.goto(ARTICLE);
    await expect(page.locator(".ad-slot")).toHaveCount(5);
    await expect(page.locator(id("top-leaderboard"))).toContainText("Advertisement");
  });
});
