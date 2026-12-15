import { expect, test } from "@playwright/test";

import { LIVE_ROUTES } from "../../src/lib/public-site/routes";

const PAGES = LIVE_ROUTES.filter((route) => !route.path.includes("["));

function verticalOffset(transform: string): number {
  if (transform === "none") return 0;
  const values = transform
    .match(/matrix\(([^)]+)\)/)?.[1]
    ?.split(",")
    .map(Number);
  return values?.[5] ?? 0;
}

test.describe("Complete enterprise frontend", () => {
  test("all 14 public pages are still under reduced motion, the home scene and hero apart, including before hydration", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    expect(PAGES).toHaveLength(14);
    for (const javaScriptEnabled of [false, true]) {
      const context = await browser.newContext({
        baseURL,
        javaScriptEnabled,
        reducedMotion: "reduce",
        viewport: { width: 390, height: 844 },
      });
      const page = await context.newPage();
      for (const route of PAGES) {
        const response = await page.goto(route.path);
        expect(response?.status(), route.path).toBe(200);
        await expect(page.locator("main h1"), route.path).toHaveCount(1);
        await expect(page.locator("[data-public-hero] h1"), route.path).toBeVisible();
        const motion = page.locator("main [data-public-motion]");
        expect(await motion.count(), route.path).toBeGreaterThan(0);
        const moving = await motion.evaluateAll(
          (elements) =>
            elements.filter((element) => {
              const style = getComputedStyle(element);
              return (
                style.transform !== "none" ||
                style.animationName !== "none" ||
                style.opacity !== "1"
              );
            }).length,
        );
        expect(moving, `${route.path}, JavaScript ${javaScriptEnabled}`).toBe(0);
        const animationNames = (selector: string) =>
          page
            .locator(selector)
            .evaluateAll((elements) =>
              elements.map((element) => getComputedStyle(element).animationName),
            );
        // The homepage's hero keeps its entrance for every visitor (product
        // owner, 2026-12-15); every other page's hero collapses it.
        const entrance = await animationNames("[data-public-hero] .lsh-enter");
        expect(entrance.length, route.path).toBeGreaterThan(0);
        expect(
          entrance.every((name) => name === (route.path === "/" ? "lsh-enter-rise" : "none")),
          route.path,
        ).toBe(true);
        // The same for the red rule at the hero's foot. No page has a red
        // rule anywhere else today, so the last check below reads an empty
        // list: it is there for the day one is added.
        const heroRule = await animationNames("[data-public-hero] > .lsh-accent-rule");
        expect(
          heroRule.every((name) => name === (route.path === "/" ? "lsh-accent-arrive" : "none")),
          route.path,
        ).toBe(true);
        if (route.path === "/") expect(heroRule).toHaveLength(1);
        const otherRules = await page
          .locator(".lsh-accent-rule")
          .evaluateAll((elements) =>
            elements
              .filter((element) => !element.parentElement?.hasAttribute("data-public-hero"))
              .map((element) => getComputedStyle(element).animationName),
          );
        expect(
          otherRules.every((name) => name === "none"),
          route.path,
        ).toBe(true);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          ),
          route.path,
        ).toBeLessThanOrEqual(1);
      }
      await context.close();
    }
  });

  test("welcomed motion rises once and never hides the business content", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.setViewportSize({ width: page.viewportSize()!.width, height: 600 });
    await page.goto("/");
    const reveal = page.locator("#businesses [data-public-motion='reveal']").first();
    expect(await reveal.evaluate((element) => getComputedStyle(element).opacity)).toBe("1");
    expect(
      verticalOffset(await reveal.evaluate((element) => getComputedStyle(element).transform)),
    ).toBeGreaterThan(0);
    await reveal.scrollIntoViewIfNeeded();
    await expect
      .poll(async () =>
        verticalOffset(await reveal.evaluate((element) => getComputedStyle(element).transform)),
      )
      .toBe(0);
    await page.evaluate(() => window.scrollTo(0, 0));
    await reveal.scrollIntoViewIfNeeded();
    expect(
      verticalOffset(await reveal.evaluate((element) => getComputedStyle(element).transform)),
    ).toBe(0);
    expect(await page.locator('main [data-stat="figure"]').allTextContents()).toEqual([
      "25+",
      "50,000+",
      "1M+",
    ]);
  });

  test("static heroes and section copy remain readable without JavaScript", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(60_000);
    const context = await browser.newContext({
      baseURL,
      javaScriptEnabled: false,
      viewport: { width: 1440, height: 1000 },
    });
    const page = await context.newPage();
    for (const route of PAGES) {
      await page.goto(route.path);
      await expect(page.locator("main h1"), route.path).toBeVisible();
      expect(await page.locator("main p").count(), route.path).toBeGreaterThan(2);
      const hiddenEntrances = await page
        .locator("main [data-public-motion]")
        .evaluateAll(
          (elements) =>
            elements.filter((element) => getComputedStyle(element).opacity === "0").length,
        );
      expect(hiddenEntrances, route.path).toBe(0);
      const endless = await page
        .locator("main *")
        .evaluateAll(
          (elements) =>
            elements.filter(
              (element) => getComputedStyle(element).animationIterationCount === "infinite",
            ).length,
        );
      expect(endless, route.path).toBe(0);
      await expect(page.locator("footer a", { hasText: "Command Center login" })).toHaveAttribute(
        "href",
        "https://lifesupply-cc-web.onrender.com/login?redirectTo=%2Fdashboard",
      );
    }
    await context.close();
  });

  test("404 recovery uses readable public actions and preserves its 404 status", async ({
    page,
  }) => {
    const response = await page.goto("/no-such-enterprise-page");
    expect(response?.status()).toBe(404);
    await expect(page.locator("main h1")).toHaveCount(1);
    const recovery = page.locator("main ul a");
    expect(await recovery.count()).toBeGreaterThan(5);
    for (const link of await recovery.all()) {
      expect(
        await link.evaluate((element) => parseFloat(getComputedStyle(element).fontSize)),
      ).toBeGreaterThanOrEqual(14);
    }
  });
});

test("leadership dialogs contain keyboard focus, close on Escape and return to their card", async ({
  page,
}) => {
  await page.goto("/about-us#board");
  for (const anchor of ["abdul-ladha", "keith-dolo", "barrett-sleeman", "david-vogt"]) {
    const card = page.locator(`#board a[href="#${anchor}"]`);
    await card.click();
    const dialog = page.locator(`#${anchor}`);
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute("aria-modal", "true");
    const close = dialog.locator("[data-profile-close]");
    await expect(close).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(card).toBeFocused();
    expect(await page.evaluate(() => document.body.style.overflow)).not.toBe("hidden");
  }
});

test("policy contents land on open sections clear of the header without JavaScript", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(60_000);
  const context = await browser.newContext({
    baseURL,
    javaScriptEnabled: false,
    reducedMotion: "reduce",
    viewport: { width: 1440, height: 1000 },
  });
  const page = await context.newPage();
  for (const path of ["/privacy", "/terms", "/accessibility"]) {
    await page.goto(path);
    const links = await page
      .getByRole("navigation", { name: "On this page" })
      .getByRole("link")
      .evaluateAll((elements) => elements.map((element) => element.getAttribute("href")!));
    for (const hash of links) {
      await page.goto(path + hash);
      const section = page.locator(hash);
      await expect(section).toBeVisible();
      expect(
        await section.evaluate((element) => element.closest("details:not([open])") === null),
      ).toBe(true);
      const targetBox = await section.boundingBox();
      const headerBox = await page.locator("header").boundingBox();
      if (targetBox && headerBox)
        expect(targetBox.y, path + hash).toBeGreaterThanOrEqual(headerBox.y + headerBox.height - 1);
    }
  }
  await context.close();
});
