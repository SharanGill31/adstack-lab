import { expect, test } from "@playwright/test";
import { readCls, recordLayoutShifts } from "./helpers/cls";
import { tcfapi, waitForCmp, type TCData } from "./helpers/tcf";

const ARTICLE = "/daily-ledger/how-to-vote-in-northmere";
const GOOGLE = "755";
const XANDR = "32";

test.describe("consent", () => {
  test("first visit shows the banner, exposes __tcfapi and requests nothing third-party", async ({ page }) => {
    const requests: string[] = [];
    page.on("request", (r) => requests.push(r.url()));

    await page.goto(ARTICLE);
    const banner = page.getByRole("dialog", { name: "Your privacy choices" });
    await expect(banner).toBeVisible();
    await waitForCmp(page);

    const ping = await tcfapi<{ cmpLoaded: boolean; displayStatus: string; gdprApplies: boolean }>(page, "ping");
    expect(ping).toMatchObject({ cmpLoaded: true, displayStatus: "visible", gdprApplies: true });
    expect((await tcfapi(page, "getTCData")).eventStatus).toBe("cmpuishown");

    await page.waitForLoadState("networkidle");
    const origin = new URL(page.url()).origin;
    expect(requests.filter((u) => !u.startsWith(origin) && !u.startsWith("data:"))).toEqual([]);
    // The vendor list is only fetched once the reader decides.
    expect(requests.filter((u) => u.includes("/gvl/"))).toEqual([]);
  });

  test("Accept all encodes consent for the partners, persists it and survives a reload", async ({ page, context }) => {
    await page.goto(ARTICLE);
    const gvl = page.waitForRequest((r) => r.url().endsWith("/gvl/vendor-list.json"));
    await page.getByRole("button", { name: "Accept all" }).click();
    await gvl;
    await expect(page.getByRole("dialog")).toBeHidden();

    const data = await tcfapi(page, "getTCData");
    expect(data).toMatchObject({ eventStatus: "useractioncomplete", gdprApplies: true, cmpId: 4095 });
    expect(data.tcString).toMatch(/^C[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/);
    expect(data.purpose.consents["1"]).toBe(true);
    expect(data.vendor.consents[GOOGLE]).toBe(true);
    expect(data.vendor.consents[XANDR]).toBe(true);

    const cookie = (await context.cookies()).find((c) => c.name === "euconsent-v2");
    expect(cookie?.value).toBe(encodeURIComponent(data.tcString));

    let gvlAgain = false;
    page.on("request", (r) => (gvlAgain ||= r.url().includes("/gvl/")));
    await page.reload();
    await waitForCmp(page);
    const restored = await tcfapi(page, "getTCData");
    expect(restored).toMatchObject({ tcString: data.tcString, eventStatus: "tcloaded" });
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(gvlAgain).toBe(false);
  });

  test("Reject all encodes no consent for any partner", async ({ page }) => {
    await page.goto(ARTICLE);
    await page.getByRole("button", { name: "Reject all" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();

    const data: TCData = await tcfapi(page, "getTCData");
    expect(data.tcString).not.toBe("");
    expect(Object.values(data.purpose.consents).some(Boolean)).toBe(false);
    expect(Object.values(data.purpose.legitimateInterests).some(Boolean)).toBe(false);
    expect(data.vendor.consents[GOOGLE]).toBeFalsy();
    expect(data.vendor.consents[XANDR]).toBeFalsy();
  });

  test("the decision carries across client-side navigation and to the other publication", async ({ page }) => {
    await page.goto("/daily-ledger");
    await page.getByRole("button", { name: "Accept all" }).click();
    await page.locator('main a[href^="/daily-ledger/"]').first().click();
    await expect(page).toHaveURL(/\/daily-ledger\/.+/);
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await page.goto("/pitchside");
    await waitForCmp(page);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect((await tcfapi(page, "getTCData")).vendor.consents[GOOGLE]).toBe(true);
  });

  test("Privacy settings forgets the decision and asks again", async ({ page }) => {
    await page.goto(ARTICLE);
    await page.getByRole("button", { name: "Accept all" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();

    await page.getByRole("button", { name: "Privacy settings" }).click();
    await page.waitForLoadState("load");
    await expect(page.getByRole("dialog", { name: "Your privacy choices" })).toBeVisible();
    await waitForCmp(page);
    expect((await tcfapi(page, "getTCData")).tcString).toBe("");
  });

  test("showing and dismissing the banner causes no layout shift", async ({ page }) => {
    await recordLayoutShifts(page);
    await page.goto(ARTICLE);
    await page.getByRole("button", { name: "Accept all" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await page.waitForTimeout(300);
    expect((await readCls(page)).value).toBe(0);
  });
});
