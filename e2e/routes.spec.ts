import { expect, test } from "@playwright/test";

test("home lists both publications", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "AdStack Lab" })).toBeVisible();
  await expect(page.getByRole("link", { name: /The Daily Ledger/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Pitchside/ })).toBeVisible();
});

for (const site of [
  { id: "daily-ledger", name: "The Daily Ledger", section: "Elections" },
  { id: "pitchside", name: "Pitchside", section: "Football" },
]) {
  test(`${site.name} front page links to articles`, async ({ page }) => {
    await page.goto(`/${site.id}`);
    await expect(page).toHaveTitle(new RegExp(site.name));
    await expect(page.getByRole("region", { name: site.section })).toBeVisible();
    expect(await page.locator(`main a[href^="/${site.id}/"]`).count()).toBeGreaterThan(2);
  });
}

test("article is server-rendered with body, tags and related links", async ({ page }) => {
  // JavaScript disabled: proves the article is complete in the server HTML.
  await page.context().route("**/*.js", (route) => route.abort());
  await page.goto("/daily-ledger/northmere-council-election-date-set");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Northmere council election");
  expect(await page.locator("article p").count()).toBeGreaterThanOrEqual(5);
  await expect(page.getByRole("list", { name: "Tags" })).toContainText("local-election");
  await expect(page.getByRole("complementary", { name: "More stories" }).getByRole("link")).toHaveCount(4);
});

test("client navigation from front page to article", async ({ page }) => {
  await page.goto("/pitchside");
  const first = page.locator('main a[href^="/pitchside/"]').first();
  const title = (await first.textContent())!.trim();
  await first.click();
  await expect(page).toHaveURL(/\/pitchside\/[a-z0-9-]+$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
});

for (const path of ["/no-such-site", "/daily-ledger/no-such-article", "/pitchside/northmere-council-election-date-set"]) {
  test(`unknown route ${path} returns 404`, async ({ page }) => {
    const response = await page.goto(path);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  });
}
