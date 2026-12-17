import { expect, test } from "@playwright/test";

const APP_PAGES = ["/app", "/app/plans", "/app/stats", "/app/students", "/app/settings"];

test("the icons and the manifest are served", async ({ request }) => {
  for (const [path, type] of [
    ["/favicon.ico", "image/x-icon"],
    ["/icon.svg", "image/svg+xml"],
    ["/apple-icon.png", "image/png"],
    ["/icons/icon-192.png", "image/png"],
    ["/icons/icon-512.png", "image/png"],
    ["/icons/icon-maskable-512.png", "image/png"],
  ]) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(200);
    expect(res.headers()["content-type"], path).toContain(type);
  }
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest.name).toBe("Training App");
  expect(manifest.icons.map((i: { src: string }) => i.src)).toContain("/icons/icon-512.png");
});

test("the landing page shows the logo", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Training App" })).toBeVisible();
  await expect(page.locator("main svg").first()).toBeVisible();
  await expect(page.locator('link[rel="icon"]').first()).toHaveAttribute("href", /favicon|icon/);
  await context.close();
});

test("the logo leads every app header home to the calendar", async ({ page }) => {
  await page.goto("/app/settings");
  await page.getByRole("link", { name: "Training App: calendar" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole("heading", { name: "Training", exact: true })).toBeVisible();
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`app headers with the logo fit a 375px screen (${colorScheme})`, async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      storageState: "e2e/.auth/state.json",
      viewport: { width: 375, height: 812 },
      colorScheme,
      baseURL,
    });
    const page = await context.newPage();
    for (const path of APP_PAGES) {
      await page.goto(path);
      await expect(page.getByRole("link", { name: "Training App: calendar" }), path).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, path).toBe(0);
    }
    await context.close();
  });
}
