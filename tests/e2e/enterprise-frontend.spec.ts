import { expect, test } from "@playwright/test";

const WIDTHS = [320, 390, 768, 1440];

test.describe("Enterprise frontend slice 1", () => {
  test("shortens local Medical navigation without dropping fragment targets", async ({ page }) => {
    await page.goto("/medical-supply-solutions");
    const nav = page.getByRole("navigation", { name: "On this page" });
    expect(await nav.getByRole("link").allTextContents()).toEqual([
      "Supply categories",
      "Our stores",
      "Business purchasing",
      "In development",
      "Suppliers",
    ]);
    for (const id of [
      "customers",
      "categories",
      "market",
      "stores",
      "ordering-support",
      "professional-buyers",
      "technology",
      "portals",
      "foundation",
      "suppliers",
      "lifesupply",
      "wellmart-medical",
      "balkowitsch",
    ]) {
      const target = page.locator(`#${id}`);
      await expect(target).toHaveCount(1);
      expect(await target.evaluate((el) => !!el.closest("details:not([open])")), id).toBe(false);
    }
  });

  test("server/no-JS content includes final figures, all anchors, and all three illustrative portal views", async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
    const page = await context.newPage();
    await page.goto("/");
    // Home's photograph is the pinned scene behind the page since 2026-12-11;
    // without JavaScript its three plates are all there, moved by the
    // stylesheet where the browser can.
    await expect(page.locator('[data-home-scene] [data-scene-layer="far"] img')).toBeVisible();
    await expect(page.locator("[data-home-scene] [data-scene-layer] img")).toHaveCount(3);
    await expect(page.locator("[data-public-hero] h1")).toBeVisible();
    expect(await page.locator('main [data-stat="figure"]').allTextContents()).toEqual([
      "25+",
      "50,000+",
      "1M+",
    ]);
    await expect(page.locator("#businesses")).toBeVisible();
    await page.goto("/medical-supply-solutions#portals");
    await expect(
      page.locator('[data-public-hero] [data-hero-graphic="suppliesFlatlay"] img'),
    ).toBeVisible();
    await expect(page.locator("[data-public-hero] h1")).toBeVisible();
    await expect(page.locator("#portals")).toBeVisible();
    await page.getByText("Explore the illustrative portal concept", { exact: true }).click();
    const concept = page.locator("[data-portal-concept]");
    await expect(concept).not.toHaveAttribute("data-enhanced");
    await expect(concept.locator("[data-portal-controls]")).toBeHidden();
    await expect(concept.getByRole("tabpanel")).toHaveCount(3);
    for (const panel of await concept.getByRole("tabpanel").all())
      await expect(panel).toBeVisible();
    await expect(concept).toContainText("Demonstration data is fictional");
    await expect(concept).toContainText(
      "No live product, organization, account, or order is shown",
    );
    await context.close();
  });

  for (const width of WIDTHS) {
    test(`reflows Home, Medical and the expanded reporting concept at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      for (const route of ["/", "/medical-supply-solutions"]) {
        await page.goto(route);
        await expect(page.locator("h1")).toHaveCount(1);
        const hero = page.locator("[data-public-hero]");
        await expect(hero).toHaveCount(1);
        await expect(page.locator("[data-editorial-hero]")).toHaveCount(0);
        expect(await hero.locator("h1").evaluate((el) => getComputedStyle(el).textTransform)).toBe(
          "none",
        );
        expect(await hero.locator("h1").evaluate((el) => getComputedStyle(el).color)).toBe(
          "rgb(255, 255, 255)",
        );
        // Home's hero fills the first view beneath the 7.5rem header, over
        // the pinned scene (product owner, 2026-12-11); the page heroes keep
        // their fixed minimum.
        expect(await hero.evaluate((el) => getComputedStyle(el).minHeight)).toBe(
          route === "/" ? "780px" : width >= 1024 ? "448px" : "0px",
        );
        await expect(
          route === "/"
            ? page.locator('[data-home-scene] [data-scene-layer="far"]')
            : hero.locator('[data-hero-graphic="suppliesFlatlay"]'),
        ).toHaveAttribute("aria-hidden", "true");
        if (route !== "/") {
          await page.getByText("Explore the illustrative portal concept", { exact: true }).click();
          await page
            .locator("[data-portal-concept]")
            .getByRole("tab", { name: "Reporting" })
            .click();
        }
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          ),
          `${route} at ${width}`,
        ).toBeLessThanOrEqual(1);
        for (const image of await hero.locator("img").all()) {
          await expect
            .poll(() => image.evaluate((img) => (img as HTMLImageElement).naturalWidth))
            .toBeGreaterThan(0);
        }
      }
    });
  }
});
