import { expect, test } from "@playwright/test";

/** Approved enterprise slice: a scoped supplier selection, not an endorsement wall. */
test.describe("Static supplier logo selection", () => {
  test("is first in the footer, names six carried brands once and decodes every mark", async ({
    page,
  }) => {
    await page.goto("/");
    const band = page.locator("[data-supplier-marquee]");
    await band.scrollIntoViewIfNeeded();
    await expect(band).toBeVisible();
    await expect(band).toContainText("Brands carried across our stores");
    expect(
      await band.evaluate(
        (el) => el.parentElement?.tagName === "FOOTER" && el.parentElement.firstElementChild === el,
      ),
    ).toBe(true);
    const images = band.locator("img");
    await expect(images).toHaveCount(6);
    await expect(band.locator("ul")).toHaveCount(1);
    await expect(band.locator('[aria-hidden="true"] img')).toHaveCount(0);
    const names = await images.evaluateAll((all) => all.map((img) => img.getAttribute("alt")));
    expect(names.every(Boolean)).toBe(true);
    expect(new Set(names).size).toBe(6);
    for (let i = 0; i < 6; i++) {
      await expect
        .poll(() => images.nth(i).evaluate((img) => (img as HTMLImageElement).naturalWidth))
        .toBeGreaterThan(0);
    }
  });

  for (const reducedMotion of ["reduce", "no-preference"] as const) {
    test(`has no moving belt or animated marks with ${reducedMotion} motion`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion });
      await page.goto("/");
      const band = page.locator("[data-supplier-marquee]");
      await band.scrollIntoViewIfNeeded();
      await expect(band.locator(".lsh-marquee-belt, .lsh-marquee-copy")).toHaveCount(0);
      const animationNames = await band
        .locator("ul, li, img")
        .evaluateAll((all) => all.map((el) => getComputedStyle(el).animationName));
      expect(animationNames.every((name) => name === "none")).toBe(true);
      expect(
        await band.evaluate((el) => el.scrollWidth <= document.documentElement.clientWidth),
      ).toBe(true);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(1);
    });
  }
});
