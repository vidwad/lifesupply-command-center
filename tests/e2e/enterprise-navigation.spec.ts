import { expect, test } from "@playwright/test";

test.describe("Enterprise public navigation", () => {
  test.use({ reducedMotion: "reduce" });

  test("keeps mouse visibility and aria-expanded in sync, including Escape while hovered", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "desktop disclosures only");
    await page.goto("/about-us");
    const nav = page.getByRole("navigation", { name: "Primary navigation" });
    const trigger = nav.getByRole("button", { name: /Solutions menu$/ });
    const panel = page.locator("#lsh-menu-solutions");

    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(panel).toBeHidden();
    await expect(panel).toHaveAttribute("hidden", "");
    await expect(panel).toHaveAttribute("inert", "");
    await trigger.hover();
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await expect(panel).toBeVisible();
    await page.mouse.move(0, 200);
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(panel).toBeHidden();

    await trigger.hover();
    await expect(panel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(panel).toBeHidden();
    await expect(panel).toHaveAttribute("inert", "");
    // The pointer is still over the trigger, and returning focus must not
    // reveal a supposedly dismissed panel through hover/focus CSS.
    await page.keyboard.press("Tab");
    await expect(nav.getByRole("link", { name: "Investors", exact: true })).toBeFocused();
    await expect(panel).toBeHidden();
  });

  test("opens by Tab without a second focus-plus-Enter toggle and returns focus from a panel", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "desktop disclosures only");
    await page.goto("/about-us");
    const nav = page.getByRole("navigation", { name: "Primary navigation" });
    const trigger = nav.getByRole("button", { name: /Solutions menu$/ });
    const panel = page.locator("#lsh-menu-solutions");

    await nav.getByRole("link", { name: "Medical Supplies", exact: true }).focus();
    await page.keyboard.press("Tab");
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await expect(panel).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await expect(panel).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(panel.getByRole("link", { name: "Clinic Solutions", exact: true })).toBeFocused();
    await page.mouse.move(0, 200);
    await expect(panel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(panel).toBeHidden();
    await expect(panel).toHaveAttribute("hidden", "");
    await expect(panel).toHaveAttribute("inert", "");

    // Explicit activation after dismissal reopens; subsequent activation
    // closes normally, rather than disabling the disclosure button.
    await page.keyboard.press("Enter");
    await expect(panel).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(panel).toBeHidden();
    await page.keyboard.press("Tab");
    await expect(nav.getByRole("link", { name: "Investors", exact: true })).toBeFocused();
  });

  test("supports focus-plus-Space and closes when focus leaves either desktop group", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "desktop disclosures only");
    await page.goto("/about-us");
    const nav = page.getByRole("navigation", { name: "Primary navigation" });
    const solutions = nav.getByRole("button", { name: /Solutions menu$/ });
    const solutionsPanel = page.locator("#lsh-menu-solutions");
    const investors = nav.getByRole("button", { name: /Investors menu$/ });
    const investorsPanel = page.locator("#lsh-menu-investors");

    await solutions.focus();
    await expect(solutionsPanel).toBeVisible();
    await solutions.press("Space");
    await expect(solutions).toHaveAttribute("aria-expanded", "true");
    await expect(solutionsPanel).toBeVisible();
    await investors.focus();
    await investors.press("Enter");
    await expect(solutions).toHaveAttribute("aria-expanded", "false");
    await expect(solutionsPanel).toBeHidden();
    await expect(investors).toHaveAttribute("aria-expanded", "true");
    await expect(investorsPanel).toBeVisible();
    await nav.getByRole("link", { name: "Contact", exact: true }).focus();
    await expect(investors).toHaveAttribute("aria-expanded", "false");
    await expect(investorsPanel).toBeHidden();
    await expect(investorsPanel).toHaveAttribute("inert", "");
  });

  test("returns mobile Escape focus from a child link and removes the closed panel", async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "mobile disclosure only");
    await page.goto("/about-us");
    const toggle = page.getByRole("button", { name: /navigation$/ });
    await toggle.click();
    const panel = page.locator("#lsh-mobile-menu");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await panel.getByRole("button", { name: "Expand Solutions", exact: true }).click();
    await panel.getByRole("link", { name: "Pharmacy Solutions", exact: true }).focus();
    await page.keyboard.press("Escape");
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(panel).toHaveCount(0);

    await toggle.press("Enter");
    await expect(panel).toBeVisible();
    await expect(panel.locator("#lsh-mobile-group-solutions")).toHaveAttribute("inert", "");
    await panel.getByRole("link", { name: "Contact", exact: true }).focus();
    await page.locator("#lsh-main").focus();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(panel).toHaveCount(0);
  });

  test("keeps primary navigation legible and disclosure controls at least 44px", async ({
    page,
    isMobile,
  }) => {
    await page.goto("/about-us");
    if (isMobile) await page.getByRole("button", { name: "Open navigation" }).click();
    const nav = page.getByRole("navigation", {
      name: isMobile ? "Mobile navigation" : "Primary navigation",
      exact: true,
    });
    await expect(nav).toBeVisible();
    const sizes = await nav.locator("a, button").evaluateAll((nodes) =>
      nodes
        .filter((node) => node.getBoundingClientRect().height > 0)
        .map((node) => ({
          label: node.textContent?.trim(),
          font: parseFloat(getComputedStyle(node).fontSize),
          height: node.getBoundingClientRect().height,
        })),
    );
    expect(sizes.length).toBeGreaterThanOrEqual(5);
    for (const size of sizes) {
      expect(size.font, size.label).toBeGreaterThanOrEqual(14);
      expect(size.height, size.label).toBeGreaterThanOrEqual(44);
    }
    const disclosureButtons = isMobile
      ? page.locator("header button[aria-controls]:visible")
      : nav.locator("button[aria-controls]");
    await expect(disclosureButtons).toHaveCount(isMobile ? 4 : 2);
    for (const button of await disclosureButtons.all()) {
      const rect = await button.boundingBox();
      expect(rect).not.toBeNull();
      expect(rect!.width).toBeGreaterThanOrEqual(44);
      expect(rect!.height).toBeGreaterThanOrEqual(44);
    }
    const login = page.locator("footer").getByRole("link", { name: "Command Center login" });
    const url = new URL((await login.getAttribute("href"))!);
    expect(url.origin).toBe("https://lifesupply-cc-web.onrender.com");
    expect(url.pathname).toBe("/login");
    expect(url.searchParams.get("redirectTo")).toBe("/dashboard");
  });
});
