import { expect, test } from "@playwright/test";

const FIGURES = ["25+", "50,000+", "1M+"];

test.describe("LifeSupply visual motion polish", () => {
  test("counters visibly animate once while accessible values stay invariant", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.setViewportSize({ width: page.viewportSize()!.width, height: 500 });
    await page.goto("/");
    const counters = page.locator("main [data-count-up]");
    await expect(counters).toHaveCount(3);
    const visual = counters.nth(1).locator("[data-counter-visual]");
    await counters.nth(1).scrollIntoViewIfNeeded();
    const samples = await visual.evaluate(async (element) => {
      const values: string[] = [];
      const end = performance.now() + 1900;
      while (performance.now() < end) {
        values.push(element.textContent ?? "");
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      return values;
    });
    expect(new Set(samples).size).toBeGreaterThan(2);
    expect(samples.some((value) => value !== "50,000+")).toBe(true);
    await expect(visual).toHaveText("50,000+");
    expect(await page.locator('main [data-stat="figure"]').allTextContents()).toEqual(FIGURES);
    await expect(visual).toHaveAttribute("aria-hidden", "true");
    await page.evaluate(() => window.scrollTo(0, 0));
    await counters.nth(1).scrollIntoViewIfNeeded();
    await expect(visual).toHaveText("50,000+");
  });

  test("server and reduced-motion proof show final values without animation", async ({
    browser,
    baseURL,
  }) => {
    for (const [javaScriptEnabled, reducedMotion] of [
      [false, "no-preference"],
      [false, "reduce"],
      [true, "reduce"],
    ] as const) {
      const context = await browser.newContext({
        baseURL,
        javaScriptEnabled,
        reducedMotion,
        viewport: { width: 390, height: 844 },
      });
      const page = await context.newPage();
      await page.goto("/");
      const counters = page.locator("main [data-count-up]");
      expect(await counters.locator("[data-counter-visual]").allTextContents()).toEqual(FIGURES);
      expect(await counters.locator('[data-stat="figure"]').allTextContents()).toEqual(FIGURES);
      await page.goto("/about-us");
      const band = page.locator('[data-band="desk"]');
      await band.scrollIntoViewIfNeeded();
      expect(await band.locator("[data-counter-visual]").allTextContents()).toEqual([
        "25+ years",
        "50,000+ products",
        "1 million+",
      ]);
      expect(
        await band.locator("[data-photo-depth]").evaluate((el) => getComputedStyle(el).transform),
      ).toBe("none");
      await context.close();
    }
  });

  test("exposed technology and execution diagrams retain planned statuses and full no-JavaScript rails", async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      baseURL,
      javaScriptEnabled: false,
      reducedMotion: "reduce",
      viewport: { width: 1440, height: 1000 },
    });
    const page = await context.newPage();
    await page.goto("/investor-relations");
    const technology = page.locator("[data-development-sequence]");
    await expect(technology).toBeVisible();
    await expect(technology.locator(":scope > li")).toHaveCount(3);
    await expect(page.locator("[data-execution-sequence] > li")).toHaveCount(4);
    await expect(page.locator("[data-execution-sequence]")).toContainText(
      /Define.*Pilot.*Launch.*Expand/s,
    );
    expect(
      await page.locator("[data-execution-sequence]").getByText("Planned", { exact: true }).count(),
    ).toBe(4);
    const rails = page.locator("[data-sequence-connector] > span");
    await expect(rails).toHaveCount(5);
    for (const rail of await rails.all())
      expect(await rail.evaluate((el) => getComputedStyle(el).transform)).toBe(
        "matrix(1, 0, 0, 1, 0, 0)",
      );
    await context.close();
  });

  test("desktop connectors draw in and settle at their final length", async ({
    page,
    isMobile,
  }) => {
    test.skip(
      isMobile,
      "horizontal connector drawing is a desktop treatment; mobile uses a vertical static rail",
    );
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.setViewportSize({ width: 1440, height: 600 });
    await page.goto("/investor-relations");
    const rail = page.locator("[data-execution-sequence] [data-sequence-connector] > span").first();
    await expect(rail).toHaveCSS("transform", "matrix(0, 0, 0, 1, 0, 0)");
    await rail.scrollIntoViewIfNeeded();
    const scales = await rail.evaluate(async (el) => {
      const values: number[] = [];
      const end = performance.now() + 1250;
      while (performance.now() < end) {
        const matrix = getComputedStyle(el).transform;
        values.push(matrix === "none" ? 1 : new DOMMatrixReadOnly(matrix).a);
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      return values;
    });
    expect(scales.some((scale) => scale > 0 && scale < 1)).toBe(true);
    await expect(rail).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 0)");
  });

  test("news feature stays historical and row feedback works with keyboard focus", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/news");
    const rows = page.locator("[data-news-row]");
    await expect(rows).toHaveCount(4);
    const feature = page.locator('[data-news-feature="historical-release"]');
    await expect(feature).toContainText("Historical release");
    await expect(feature).toContainText("June 14, 2022");
    await expect(feature).toHaveAttribute("target", "_blank");
    await feature.focus();
    await expect(feature).toBeFocused();
    await expect(feature.locator("svg")).toHaveCSS("transform", "matrix(1, 0, 0, 1, 4, 0)");
    expect(await feature.evaluate((el) => getComputedStyle(el, "::before").transform)).toBe(
      "matrix(1, 0, 0, 1, 0, 0)",
    );
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(feature.locator("svg")).toHaveCSS("transform", "none");
  });

  test("the polished sections reflow at narrow widths without losing proof or statuses", async ({
    page,
  }) => {
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const route of ["/", "/about-us", "/investor-relations", "/news"]) {
        await page.goto(route);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          ),
          `${route} at ${width}px`,
        ).toBeLessThanOrEqual(1);
      }
    }
  });
});
