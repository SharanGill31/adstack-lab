import { expect, test } from "@playwright/test";
import { readCls, recordLayoutShifts } from "./helpers/cls";

const LEDGER_ARTICLE = "/daily-ledger/northmere-council-election-date-set";
const PANEL = { name: "Ad debug panel" };

test("the panel is absent without ?adsdebug=1", async ({ page }) => {
  await page.goto(LEDGER_ARTICLE);
  await page.getByRole("button", { name: "Accept all" }).click();
  await expect(page.locator(".ad-slot iframe").first()).toBeAttached({ timeout: 20_000 });
  await expect(page.getByRole("region", PANEL)).toHaveCount(0);
});

test("?adsdebug=1 shows consent, mocked bids, targeting and web vitals, without shifting the page", async ({ page }) => {
  await recordLayoutShifts(page);
  await page.goto(`${LEDGER_ARTICLE}?adsdebug=1&adsmock=1`);
  const panel = page.getByRole("region", PANEL);
  await expect(panel).toContainText("Consentpending");
  await expect(panel).toContainText("awaiting-consent");

  await page.getByRole("button", { name: "Accept all" }).click(); // the panel must not cover the banner
  await expect(panel).toContainText("Consentaccepted");
  const slot = panel.locator("[data-debug-slot=top-leaderboard]");
  await expect(slot).toContainText("appnexus: bid");
  await expect(slot).toContainText("MOCKED");
  await expect(slot).toContainText("hb_bidder=appnexus");
  await expect(slot).toContainText("pos=top");
  await expect(slot).toContainText("filled", { timeout: 20_000 });
  await expect(panel).toContainText("site=daily-ledger");

  for (const name of ["LCP", "CLS", "INP"]) {
    await expect(panel.locator(`[data-vital=${name}]`)).toHaveText(/^[\d.]+( ms)? \((good|needs-improvement|poor)\)$/);
  }
  const cls = await readCls(page);
  expect(cls.value, JSON.stringify(cls.entries)).toBe(0);
});

test("after Reject all, the panel shows bidders blocked by consent", async ({ page }) => {
  await page.goto(`${LEDGER_ARTICLE}?adsdebug=1&adsmock=1`);
  await page.getByRole("button", { name: "Reject all" }).click();
  const panel = page.getByRole("region", PANEL);
  await expect(panel).toContainText("Consentrejected");
  await expect(panel.locator("[data-debug-slot=top-leaderboard]")).toContainText("appnexus: blocked-consent");
  await expect(panel).not.toContainText("MOCKED");
});

test("the panel follows client-side navigation, and shows no auctions on a gpt-only site", async ({ page }) => {
  await page.goto("/pitchside?adsdebug=1");
  await page.getByRole("button", { name: "Accept all" }).click();
  const panel = page.getByRole("region", PANEL);
  await expect(panel).toContainText("pagetype=front");
  await panel.getByRole("button", { name: "Ad debug" }).click(); // out of the way of the links

  await page.locator('main a[href^="/pitchside/"]').first().click();
  await page.waitForURL(/\/pitchside\/.+/);
  await panel.getByRole("button", { name: "Ad debug" }).click();
  await expect(panel).toContainText("pagetype=article");
  await expect(panel).not.toContainText("pagetype=front");
  await expect(panel.locator("[data-debug-slot=top-leaderboard]")).toHaveCount(1);
  await expect(panel).not.toContainText("auction:");
});
