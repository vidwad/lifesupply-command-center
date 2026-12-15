import { expect, test } from "@playwright/test";

import { about } from "@/lib/public-site/content/about";

import { architecture } from "@/lib/public-site/content/architecture";

import { clinics } from "@/lib/public-site/content/clinics";

import { homepage } from "@/lib/public-site/content/home";

const RENDER_ORIGIN = "https://lifesupply-cc-web.onrender.com";

/** The registered operating hosts. Nothing outbound may leave this set. */
const STORE_HOSTS = [
  "lifesupply.ca",
  "wellmartmedical.com",
  "www.lifesupplyclinics.com",
  "balkowitsch.com",
];

test.describe("LifeSupply public site", () => {
  test("renders a corporate homepage with a separate Command Center login boundary", async ({
    page,
  }) => {
    await page.goto("/");

    await expect(page.getByRole("heading", { name: homepage.title })).toBeVisible();

    const dashboardLogin = page.getByRole("link", { name: "Command Center login" }).first();

    const loginHref = await dashboardLogin.getAttribute("href");
    expect(loginHref).toBeTruthy();
    const loginUrl = new URL(loginHref!);

    expect(loginUrl.origin).toBe(RENDER_ORIGIN);
    expect(loginUrl.pathname).toBe("/login");
    expect(loginUrl.searchParams.get("redirectTo")).toBe("/dashboard");
    await expect(dashboardLogin).not.toHaveAttribute("href", /^\/dashboard/);
  });

  test("keeps principal public corporate routes reachable", async ({ page }) => {
    for (const route of [
      "/about-us",
      "/medical-supply-solutions",
      "/pharmacy-solutions",
      "/investor-relations",
      "/news",
      "/contact",
      "/clinic-solutions",
      "/metabolic-health",
      "/connected-care",
      "/partners/acquisitions",
      "/privacy",
      "/terms",
      "/accessibility",
    ]) {
      const response = await page.goto(route);
      expect(response?.ok(), `${route} should return a successful response`).toBe(true);
    }
  });

  test("gives each anchor page exactly one h1", async ({ page }) => {
    for (const route of ["/", "/about-us"]) {
      await page.goto(route);
      await expect(page.locator("h1"), `${route} h1 count`).toHaveCount(1);
    }
  });

  test("offers a skip link as the first keyboard stop", async ({ page }) => {
    await page.goto("/");
    await page.keyboard.press("Tab");

    const skipLink = page.getByRole("link", { name: "Skip to content" });
    await expect(skipLink).toBeFocused();
    // Visually hidden until focused; focus must reveal it.
    await expect(skipLink).toBeVisible();
    await expect(skipLink).toHaveAttribute("href", "#lsh-main");
    await expect(page.locator("main#lsh-main")).toHaveCount(1);
  });

  test("marks the current route in the navigation that is in use", async ({ page, isMobile }) => {
    await page.goto("/about-us");
    if (isMobile) {
      await page.getByRole("button", { name: "Open navigation" }).click();
    }
    // The desktop nav stays in the DOM (display: none) on mobile, so scope to
    // whichever navigation the viewport actually uses.
    const nav = isMobile
      ? page.locator("#lsh-mobile-menu")
      : page.getByRole("navigation", { name: "Primary navigation" });
    const current = nav.locator('a[aria-current="page"]');
    await expect(current).toHaveCount(1);
    // The grouped header marks the About group's trigger; the mobile panel marks the same link.
    await expect(current).toHaveText(/^about/i);
  });

  test("hides the header while reading down and brings it back on scroll up", async ({ page }) => {
    await page.goto("/");
    const header = page.locator("header");
    await expect(header).toBeInViewport();

    // The direction listener attaches at hydration, so a single scroll fired
    // before that is lost rather than late. Repeat the stimulus inside the
    // poll: every step is past the 96px "always show" zone and carries a
    // downward delta, so the first one to land after hydration hides it.
    await expect
      .poll(
        async () => {
          await page.evaluate(() => window.scrollBy(0, 400));
          return (await header.boundingBox())?.y ?? 0;
        },
        { timeout: 8000 },
      )
      .toBeLessThan(0);

    // Any upward movement returns it immediately. One step, not a loop: the
    // listener is provably attached by now, and scrolling all the way to the
    // top would put the header back under the utility strip rather than at 0.
    //
    // Let the last downward frame settle first. The hook coalesces scrolls
    // onto an animation frame, so an immediate upward scroll would be folded
    // into the same frame as the last downward one and still read as down.
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await page.evaluate(() => window.scrollBy(0, -300));
    await expect.poll(async () => (await header.boundingBox())?.y ?? -1, { timeout: 8000 }).toBe(0);
  });

  test("draws the home hero over the pinned three-plate scene, decoded without footage", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator("video")).toHaveCount(0);
    const hero = page.locator("[data-public-hero]");
    await expect(hero).toHaveCount(1);
    await expect(hero.locator("h1")).toHaveCount(1);
    await expect(page.locator("[data-editorial-hero]")).toHaveCount(0);
    // Since 2026-12-11 the hero photograph is a pinned scene behind the
    // whole page: three generated plates of it, each decorative.
    await expect(hero).toHaveAttribute("data-hero-ground", "scene");
    const scene = page.locator("[data-home-scene]");
    await expect(scene).toHaveAttribute("aria-hidden", "true");
    await expect(scene.locator("[data-scene-layer]")).toHaveCount(3);
    await expect(scene.locator("[data-hero-band]")).toHaveCount(0);
    for (const layer of ["mid", "near"]) {
      const plate = scene.locator(`[data-scene-layer="${layer}"] img`);
      await expect(plate).toHaveAttribute("alt", "");
      await expect
        .poll(() => plate.evaluate((img) => (img as HTMLImageElement).naturalWidth), {
          timeout: 10000,
        })
        .toBeGreaterThan(0);
    }
    // The stage keeps its black ground, which the two upper plates need.
    expect(
      await page
        .locator("[data-home-parallax]")
        .evaluate((el) => getComputedStyle(el).backgroundColor),
    ).toBe("rgb(0, 0, 0)");
    const backdrop = scene.locator('[data-scene-layer="far"]');
    await expect(backdrop).toHaveAttribute("aria-hidden", "true");
    const image = backdrop.locator("img");
    await expect(image).toHaveAttribute("alt", "");
    await expect
      .poll(() => image.evaluate((img) => (img as HTMLImageElement).naturalWidth), {
        timeout: 10000,
      })
      .toBeGreaterThan(0);
    await expect(page.getByRole("button", { name: /background video/ })).toHaveCount(0);
  });

  test("renders the approved figures immediately with group-wide and cumulative scope", async ({
    page,
  }) => {
    await page.goto("/");
    const glance = page.getByRole("heading", {
      name: "The scale of our operating businesses.",
    });
    await glance.scrollIntoViewIfNeeded();
    // Accessible facts stay invariant while their aria-hidden visual counts.
    const stats = page.locator('main [data-stat="figure"]');
    await expect(stats).toHaveCount(3);
    expect(await stats.allTextContents()).toEqual(["25+", "50,000+", "1M+"]);
    await expect(stats.nth(0)).toHaveText("25+");
    await expect(stats.nth(1)).toHaveText("50,000+");
    await expect(stats.nth(2)).toHaveText("1M+");
    // The source line under the three figures came off on 2026-09-14
    // (product owner): the band carries the figures and their labels only.
    const band = page.locator("section", { has: glance });
    await expect(band).not.toContainText("2025 Annual Report");
    await expect(band).toContainText("Reported product range across the group.");
    await expect(band).toContainText("Cumulative customers served since inception.");
  });

  test("puts stable proof and all four businesses before audience and direction routing", async ({
    page,
  }) => {
    await page.goto("/");
    const main = page.locator("main");
    const headings = main.getByRole("heading", { level: 2 });
    expect(await headings.allTextContents()).toEqual([
      homepage.glance.title,
      homepage.brands.title,
      homepage.audiences.title,
      homepage.direction.title,
      homepage.closing.title,
    ]);
    await expect(main.getByRole("heading", { name: architecture.title })).toHaveCount(0);
    await expect(main.locator('[data-band="warehouse"]')).toHaveCount(0);
    await expect(main.getByRole("heading", { name: homepage.whoWeDo.title })).toHaveCount(0);
    await expect(main.locator("#businesses a[target='_blank']")).toHaveCount(4);
    await expect(main.getByRole("link", { name: "Explore our businesses" })).toHaveAttribute(
      "href",
      /\/#businesses$/,
    );
    await expect(main.getByRole("link", { name: "Choose a store" })).toHaveAttribute(
      "href",
      /medical-supply-solutions#stores$/,
    );
    await expect(main.getByRole("link", { name: "Explore business purchasing" })).toHaveAttribute(
      "href",
      /medical-supply-solutions#professional-buyers$/,
    );
    await expect(main.getByRole("link", { name: "Supplier information" })).toHaveAttribute(
      "href",
      /medical-supply-solutions#suppliers$/,
    );
    await expect(main.getByRole("link", { name: "View all contact options" })).toHaveAttribute(
      "href",
      /\/contact\/?$/,
    );
  });

  test("sends each developing card to its own page under Solutions", async ({ page }) => {
    for (const [title, path] of [
      ["Metabolic Health Solutions", "/metabolic-health"],
      ["Pharmacy Solutions", "/pharmacy-solutions"],
    ] as const) {
      await page.goto("/");
      const card = page.locator("main").getByRole("link", { name: title, exact: true });
      await expect(card, title).toHaveCount(1);
      await card.scrollIntoViewIfNeeded();
      await card.click();
      await expect(page, title).toHaveURL(new RegExp(`${path}/?$`));
      // It landed on the real page, not a redirect stub or an empty shell.
      await expect(page.locator("main").getByRole("heading", { level: 1 })).toBeVisible();
    }
  });

  test("keeps the hero heading one accessible sentence while its words animate", async ({
    page,
  }) => {
    await page.goto("/about-us");
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1, name: about.hero.title })).toBeVisible();
  });

  test("preserves About history and development boundaries while Home uses a compact summary", async ({
    page,
  }) => {
    await page.goto("/about-us");
    const main = page.locator("main");
    // About's hero is a commissioned conceptual image since 2026-09-12; the
    // legacy photograph that stood here is now the homepage hero.
    await expect(main.locator('[data-hero-graphic="aboutMedtech"] img')).toHaveCount(1);
    await expect(main.locator('[data-hero-band="data"]')).toHaveCount(0);
    const bands = main.locator("[data-band]");
    // One on About since 2026-09-11: the warehouse band went to the homepage
    // with the operating-base section, and is checked there.
    await expect(bands).toHaveCount(1);
    await page.goto("/");
    await expect(page.locator("main").locator('[data-band="warehouse"]')).toHaveCount(0);
    await page.goto("/about-us");
    for (const index of [0]) {
      const band = bands.nth(index);
      // The photograph's layer is decorative; the band's one line is real text.
      await expect(band.locator('[aria-hidden="true"] img')).toHaveCount(1);
      await band.scrollIntoViewIfNeeded();
      await expect
        .poll(() => band.locator("img").evaluate((img) => (img as HTMLImageElement).naturalWidth))
        .toBeGreaterThan(0);
    }
    await expect(bands.nth(0)).toContainText("more than 25 years of operating history");
    await expect(bands.nth(0)).toContainText("reported across the group");
    await expect(bands.nth(0)).toContainText("cumulatively since inception");
    await expect(bands.nth(0)).toContainText("do not represent current active customers");
    // The removed sections are gone, and About closes on the board since
    // 2026-09-11, with nothing after it but the footer.
    await expect(main.getByText(/Shared capabilities|Published entities/)).toHaveCount(0);
    const headings = main.getByRole("heading", { level: 2 });
    // About closes on the contact section since 2026-09-12 (product owner).
    await expect(headings.last()).toHaveText(about.connect.title);
    // The approved growth-strategy paragraph left the page on 2026-09-12
    // when the section was rewritten as Solutions development. It is kept
    // in the content model, unpublished, so it must not be on any page.
    await page.goto("/");
    await expect(
      page.locator("main").getByText(/The growth strategy is to acquire profitable operations/),
    ).toHaveCount(0);
    // What replaced it says plainly that neither programme can be bought.
    await expect(
      page.locator("main").getByText("These programs are currently in development."),
    ).toBeVisible();
    await expect(page.locator("main").getByText(homepage.direction.note)).toBeVisible();
    // Retitled "Solutions development" on 2026-09-12 (product owner), with
    // the card details and a plain unavailability line published again. Each
    // card carries its own status, and the section may never read as an offer.
    const developing = page.locator("main").getByRole("heading", {
      name: about.developing.title,
    });
    await expect(developing).toBeVisible();
    for (const item of about.developing.items) {
      await expect(page.locator("main").getByText(item.detail)).toBeVisible();
      await expect(page.locator("main").getByRole("heading", { name: item.title })).toBeVisible();
      await expect(
        page.locator("main").getByRole("link", { name: item.title, exact: true }),
      ).toBeVisible();
    }
    await expect(page.locator("main").getByText(about.developing.note)).toBeVisible();
    const section = page.locator("section", {
      has: page.getByRole("heading", { name: about.developing.title }),
    });
    // Counted in the section's own text, so a wrapper element that happens
    // to contain a badge cannot inflate the number.
    const badges = await section.evaluate(
      (el) => (el.textContent?.match(/In development/g) ?? []).length,
    );
    expect(badges).toBe(2);
    await expect(section).not.toContainText(/available now|order now|buy now|coming soon/i);
    // The tiers block renders nowhere since the About rewrite on 2026-09-12
    // (product owner). About tells the same three states as prose, and the
    // two clarifying notes went with the block, so what they drew has to be
    // drawn by the sections themselves: what runs today, what is being built
    // and cannot be bought, and what is only being assessed.
    await expect(
      page.locator("main").getByRole("heading", { name: architecture.title }),
    ).toHaveCount(0);
    await page.goto("/about-us");
    await expect(main.getByRole("heading", { name: architecture.title })).toHaveCount(0);
    await expect(main.getByText(/The two meanings of pharmacy/i)).toHaveCount(0);
    await expect(main.getByText(/How participation works/i)).toHaveCount(0);
    await expect(main.getByRole("heading", { name: about.operations.title })).toBeVisible();
    await expect(main.getByRole("heading", { name: about.priorities.title })).toBeVisible();
    await expect(main.getByRole("heading", { name: about.longerTerm.title })).toBeVisible();
    await expect(main.getByText(about.priorities.note)).toBeVisible();
    await expect(main.getByText(about.longerTerm.note)).toBeVisible();
    // The two pharmacy businesses stay apart: one being built, one only
    // assessed, each said where it belongs.
    await expect(main.getByRole("heading", { name: "Pharmacy Solutions" })).toBeVisible();
    await main
      .locator("details")
      .filter({ hasText: "Licensed pharmacy operations" })
      .locator("summary")
      .click();
    await expect(main.getByRole("heading", { name: "Licensed pharmacy operations" })).toBeVisible();
    // The original photograph gains bounded desktop depth; mobile stays still.
    const first = bands.first();
    await page.evaluate(() => window.scrollTo(0, 0));
    await first.scrollIntoViewIfNeeded();
    const before = await first
      .locator("img")
      .evaluate(
        (img) =>
          img.getBoundingClientRect().top - img.closest("[data-band]")!.getBoundingClientRect().top,
      );
    await page.mouse.wheel(0, 240);
    await page.waitForTimeout(300);
    const after = await first
      .locator("img")
      .evaluate(
        (img) =>
          img.getBoundingClientRect().top - img.closest("[data-band]")!.getBoundingClientRect().top,
      );
    if (page.viewportSize()!.width < 1024) expect(Math.abs(after - before)).toBeLessThan(0.5);
    else {
      expect(Math.abs(after - before)).toBeGreaterThan(0.5);
      expect(Math.abs(after - before)).toBeLessThan(64);
    }
    // Reduced motion: the photograph stays put.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.reload();
    await first.scrollIntoViewIfNeeded();
    const stillBefore = await first
      .locator("img")
      .evaluate(
        (img) =>
          img.getBoundingClientRect().top - img.closest("[data-band]")!.getBoundingClientRect().top,
      );
    await page.mouse.wheel(0, 240);
    await page.waitForTimeout(300);
    const stillAfter = await first
      .locator("img")
      .evaluate(
        (img) =>
          img.getBoundingClientRect().top - img.closest("[data-band]")!.getBoundingClientRect().top,
      );
    expect(Math.abs(stillAfter - stillBefore)).toBeLessThan(0.5);
  });

  test("moves the three plates of the home scene at different rates, with no control of its own", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    const root = page.locator("[data-home-parallax]");
    await expect(root).toHaveAttribute("data-scene-motion", "on");
    // This browser can run an animation from the scroll position, so the
    // stylesheet moves the plates and script writes nothing on them.
    await expect(root).toHaveAttribute("data-scene-driver", "css");
    for (const layer of ["far", "mid", "near"]) {
      const plate = page.locator(`[data-scene-layer="${layer}"]`);
      expect(await plate.evaluate((el) => getComputedStyle(el).animationName)).toBe(
        `lsh-scene-${layer}`,
      );
      expect(await plate.getAttribute("style")).toBeNull();
      // No blend mode anywhere in the stage: the upper plates carry alpha.
      expect(await plate.evaluate((el) => getComputedStyle(el).mixBlendMode)).toBe("normal");
    }
    const scene = page.locator("[data-home-scene]");
    expect(await scene.evaluate((el) => getComputedStyle(el).position)).toBe("sticky");
    expect(await scene.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");
    // The copy and its order are untouched: the scene adds no heading.
    await expect(page.locator("main h1")).toHaveCount(1);

    const scaleOf = (layer: string) =>
      page
        .locator(`[data-scene-layer="${layer}"]`)
        .evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).a);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight * 0.5));
    // Depth is the difference in rate: nearer plates have grown more.
    await expect
      .poll(async () => (await scaleOf("near")) - (await scaleOf("mid")), { timeout: 8000 })
      .toBeGreaterThan(0.01);
    await expect
      .poll(async () => (await scaleOf("mid")) - (await scaleOf("far")), { timeout: 8000 })
      .toBeGreaterThan(0.05);
    // The stage stays pinned while the page moves over it.
    expect(await scene.evaluate((el) => Math.round(el.getBoundingClientRect().top))).toBe(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);

    // The page offers no switch for the scene (product owner, 2026-12-13)
    // and the hero holds no button at all.
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.getByRole("button", { name: /Background motion/ })).toHaveCount(0);
    await expect(page.locator("[data-public-hero] button")).toHaveCount(0);
    // Nor does the system's motion setting stop it (product owner,
    // 2026-12-15): asked for reduced motion while the page is open, the
    // plates keep their animation and still separate as the page moves.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(root).toHaveAttribute("data-scene-motion", "on");
    for (const layer of ["far", "mid", "near"])
      expect(
        await page
          .locator(`[data-scene-layer="${layer}"]`)
          .evaluate((el) => getComputedStyle(el).animationName),
      ).toBe(`lsh-scene-${layer}`);
    await expect.poll(() => scaleOf("near"), { timeout: 8000 }).toBeLessThan(1.01);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight * 0.5));
    await expect
      .poll(async () => (await scaleOf("near")) - (await scaleOf("far")), { timeout: 8000 })
      .toBeGreaterThan(0.05);
    // Nothing is stored by any of it, as the privacy page says.
    expect(await page.evaluate(() => window.localStorage.length)).toBe(0);
    expect(await page.evaluate(() => window.sessionStorage.length)).toBe(0);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect(root).toHaveAttribute("data-scene-motion", "on");
  });

  // The scene and the hero's entrance are on for every visitor (product
  // owner, 2026-12-15): a system that asks for reduced motion from the start
  // gets them too, and so does a browser that never runs the page's script,
  // because the server's HTML already says the scene is on.
  for (const javaScriptEnabled of [true, false])
    test(`moves the home scene and plays the hero's entrance under reduced motion, ${
      javaScriptEnabled ? "with" : "without"
    } JavaScript`, async ({ browser, baseURL }) => {
      const context = await browser.newContext({
        baseURL,
        javaScriptEnabled,
        reducedMotion: "reduce",
        viewport: { width: 1440, height: 900 },
      });
      const page = await context.newPage();
      await page.goto("/");
      const root = page.locator("[data-home-parallax]");
      await expect(root).toHaveAttribute("data-scene-motion", "on");
      const entrance = await page
        .locator("[data-public-hero] .lsh-enter")
        .evaluateAll((elements) =>
          elements.map((element) => getComputedStyle(element).animationName),
        );
      expect(entrance.length).toBeGreaterThanOrEqual(4);
      expect(entrance.every((name) => name === "lsh-enter-rise")).toBe(true);
      // The entrance moves the copy and never hides it.
      await expect(page.locator("[data-public-hero] h1")).toBeVisible();
      for (const layer of ["far", "mid", "near"])
        expect(
          await page
            .locator(`[data-scene-layer="${layer}"]`)
            .evaluate((el) => getComputedStyle(el).animationName),
        ).toBe(`lsh-scene-${layer}`);
      const scaleOf = (layer: string) =>
        page
          .locator(`[data-scene-layer="${layer}"]`)
          .evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).a);
      const lineOf = () =>
        page
          .locator("[data-scene-progress]")
          .evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).a);
      // At the top the plates are at rest and the progress line has no length.
      expect(await scaleOf("near")).toBeLessThan(1.01);
      expect(await lineOf()).toBeLessThan(0.01);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight * 0.5));
      await expect
        .poll(async () => (await scaleOf("near")) - (await scaleOf("mid")), { timeout: 8000 })
        .toBeGreaterThan(0.01);
      await expect
        .poll(async () => (await scaleOf("mid")) - (await scaleOf("far")), { timeout: 8000 })
        .toBeGreaterThan(0.05);
      expect(await lineOf()).toBeGreaterThan(0.2);
      // The red rule at the hero's foot draws out as well.
      expect(
        await page
          .locator("[data-public-hero] > .lsh-accent-rule")
          .evaluate((el) => getComputedStyle(el).animationName),
      ).toBe("lsh-accent-arrive");
      if (javaScriptEnabled) {
        // The eased wheel is the one thing that still stands down when
        // asked. Read after script has had time to start it, had it been
        // going to: the page has scrolled and a second has passed.
        await page.waitForTimeout(1000);
        await expect(root).toHaveAttribute("data-scene-wheel", "native");
        await expect(page.locator("html")).not.toHaveClass(/lenis/);
        expect(await page.evaluate(() => "lenisVersion" in window)).toBe(false);
      }
      // Every other page's hero still collapses its entrance.
      await page.goto("/about-us");
      const elsewhere = await page
        .locator("[data-public-hero] .lsh-enter")
        .evaluateAll((elements) =>
          elements.map((element) => getComputedStyle(element).animationName),
        );
      expect(elsewhere.length).toBeGreaterThan(0);
      expect(elsewhere.every((name) => name === "none")).toBe(true);
      await context.close();
    });

  for (const size of [
    { name: "a phone", width: 390, height: 844 },
    { name: "a tablet", width: 820, height: 1180 },
    { name: "a desktop", width: 1440, height: 900 },
  ])
    test(`moves the home scene on ${size.name}`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.goto("/");
      const root = page.locator("[data-home-parallax]");
      await expect(root).toHaveAttribute("data-scene-motion", "on");
      await expect(page.getByRole("button", { name: /Background motion/ })).toHaveCount(0);
      const scaleOf = (layer: string) =>
        page
          .locator(`[data-scene-layer="${layer}"]`)
          .evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).a);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight * 0.5));
      await expect
        .poll(async () => (await scaleOf("near")) - (await scaleOf("far")), { timeout: 8000 })
        .toBeGreaterThan(0.05);
    });

  test("eases the mouse wheel on the home page where there is a mouse, and only there", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    const root = page.locator("[data-home-parallax]");
    const html = page.locator("html");
    await expect(root).toHaveAttribute("data-scene-motion", "on");
    const fine = await page.evaluate(
      () => window.matchMedia("(hover: hover) and (pointer: fine)").matches,
    );
    if (!fine) {
      // A touch screen keeps the device's own scrolling, and the library
      // that eases a wheel is never started there.
      await expect(root).toHaveAttribute("data-scene-wheel", "native");
      await page.waitForTimeout(1000);
      await expect(html).not.toHaveClass(/lenis/);
      expect(await page.evaluate(() => "lenisVersion" in window)).toBe(false);
      return;
    }
    await expect(root).toHaveAttribute("data-scene-wheel", "eased");
    await expect(html).toHaveClass(/(^|\s)lenis(\s|$)/);

    // Every position the page passes through, frame by frame.
    const record = () =>
      page.evaluate(() => {
        const seen: number[] = [];
        (window as unknown as { __seen: number[] }).__seen = seen;
        const tick = () => {
          seen.push(window.scrollY);
          if (seen.length < 600) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    const recorded = () =>
      page.evaluate(() => (window as unknown as { __seen: number[] }).__seen.slice());

    // One notch of the wheel glides to rest: the page passes through places
    // on the way instead of landing in a single step, and never goes back.
    await page.mouse.move(720, 450);
    await record();
    await page.mouse.wheel(0, 100);
    await expect.poll(() => page.evaluate(() => window.scrollY), { timeout: 8000 }).toBe(100);
    const notch = await recorded();
    expect(new Set(notch.filter((y) => y > 2 && y < 98)).size).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < notch.length; i++) expect(notch[i]!).toBeGreaterThanOrEqual(notch[i - 1]!);

    // Only the wheel is eased. A glide lasts most of a second and writes
    // the page's position on every frame, so anything else that moves the
    // page part-way through one must win, as it would in a plain browser.
    const atFoot = () =>
      page.evaluate(
        () => document.documentElement.scrollHeight - window.innerHeight - window.scrollY,
      );
    // The wait below relies on the page having moved since the last glide
    // was cut: the library's "scrolling" mark clears on the next scroll, so
    // after a key that scrolls nothing it would stay and this would time out.
    const midGlide = async (from: number) => {
      await page.evaluate((top) => window.scrollTo(0, top), from);
      await expect(html).not.toHaveClass(/lenis-scrolling/, { timeout: 10000 });
      await page.mouse.move(720, 450);
      await page.mouse.wheel(0, 300);
      await expect(html).toHaveClass(/lenis-smooth/);
    };

    // A key: End goes to the foot of the page.
    await midGlide(0);
    await page.keyboard.press("End");
    await expect.poll(atFoot, { timeout: 8000 }).toBeLessThanOrEqual(2);

    // Focus: Shift+Tab from the top goes to the last link on the page, and
    // the page follows it there instead of leaving it off screen.
    await page.reload();
    await expect(html).toHaveClass(/(^|\s)lenis(\s|$)/);
    await midGlide(0);
    await page.keyboard.press("Shift+Tab");
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const box = document.activeElement!.getBoundingClientRect();
            return box.top >= 0 && box.bottom <= window.innerHeight;
          }),
        { timeout: 8000 },
      )
      .toBe(true);
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(1000);

    // The site's own control: Back to top goes to the top.
    await midGlide(1500);
    await page.getByRole("button", { name: "Back to top" }).click();
    await expect.poll(() => page.evaluate(() => window.scrollY), { timeout: 8000 }).toBe(0);

    // A link to a section of this page lands under the section's scroll
    // margin and moves the address, exactly as it does without the easing,
    // and stays there: no glide is left to pull the page back. Followed
    // from the keyboard here, because the hero is moving under the pointer.
    const topOf = (id: string) =>
      page.evaluate(
        (section) => Math.round(document.getElementById(section)!.getBoundingClientRect().top),
        id,
      );
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator('main a[href="/#businesses"]').first().focus();
    await midGlide(0);
    await page.keyboard.press("Enter");
    await expect.poll(() => topOf("businesses"), { timeout: 10000 }).toBe(96);
    await expect(page).toHaveURL(/#businesses$/);
    await page.waitForTimeout(1000);
    expect(await topOf("businesses")).toBe(96);

    // The section index, pinned beside the page on a wide screen, pressed
    // with the mouse part-way through a glide.
    await page.setViewportSize({ width: 1760, height: 950 });
    await midGlide(0);
    await page.locator('[data-scene-rail] a[href="#home-direction"]').click();
    await expect.poll(() => topOf("home-direction"), { timeout: 10000 }).toBe(96);
    await expect(page).toHaveURL(/#home-direction$/);
    await page.waitForTimeout(1000);
    expect(await topOf("home-direction")).toBe(96);
    await page.setViewportSize({ width: 1440, height: 900 });

    // After all of that the wheel is still eased.
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(html).not.toHaveClass(/lenis-scrolling/, { timeout: 10000 });
    await page.mouse.move(720, 450);
    await record();
    await page.mouse.wheel(0, 100);
    await expect.poll(() => page.evaluate(() => window.scrollY), { timeout: 8000 }).toBe(100);
    expect(new Set((await recorded()).filter((y) => y > 2 && y < 98)).size).toBeGreaterThanOrEqual(
      3,
    );

    // When the system asks for reduced motion the wheel goes back to the
    // browser, and returns when it stops asking. It is the only part of the
    // scene that follows the setting: the plates stay on throughout.
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(root).toHaveAttribute("data-scene-wheel", "native");
    await expect(html).not.toHaveClass(/lenis/);
    await expect(root).toHaveAttribute("data-scene-motion", "on");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect(html).toHaveClass(/(^|\s)lenis(\s|$)/);

    // Leaving the home page takes the easing down with it: no other page
    // has it.
    await page.locator('header a[href="/about-us"]').first().click();
    await expect(page).toHaveURL(/\/about-us$/);
    await expect(html).not.toHaveClass(/lenis/);
  });

  test("moves the home scene from script where the browser has no scroll timelines", async ({
    page,
  }) => {
    // The same camera, applied by script: what a browser without view
    // timelines gets. Only the script's own feature check is overridden.
    await page.addInitScript(() => {
      const supports = CSS.supports.bind(CSS);
      CSS.supports = ((...args: [string, string?]) =>
        String(args[0]).includes("animation-timeline")
          ? false
          : supports(...(args as [string]))) as typeof CSS.supports;
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    const root = page.locator("[data-home-parallax]");
    await expect(root).toHaveAttribute("data-scene-motion", "on");
    await expect(root).toHaveAttribute("data-scene-driver", "script");
    const scaleOf = (layer: string) =>
      page
        .locator(`[data-scene-layer="${layer}"]`)
        .evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).a);
    expect(
      await page
        .locator('[data-scene-layer="near"]')
        .evaluate((el) => getComputedStyle(el).animationName),
    ).toBe("none");
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight * 0.5));
    await expect
      .poll(async () => (await scaleOf("near")) - (await scaleOf("mid")), { timeout: 8000 })
      .toBeGreaterThan(0.01);
    await expect
      .poll(async () => (await scaleOf("mid")) - (await scaleOf("far")), { timeout: 8000 })
      .toBeGreaterThan(0.05);
    // If the system asks for reduced motion part-way down the page, script
    // goes on moving the plates (product owner, 2026-12-15): they stay where
    // the page has brought them, and follow it back to rest at the top.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(root).toHaveAttribute("data-scene-motion", "on");
    await expect(root).toHaveAttribute("data-scene-driver", "script");
    expect((await scaleOf("near")) - (await scaleOf("far"))).toBeGreaterThan(0.05);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(() => scaleOf("near"), { timeout: 8000 }).toBeLessThan(1.01);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight * 0.5));
    await expect
      .poll(async () => (await scaleOf("near")) - (await scaleOf("far")), { timeout: 8000 })
      .toBeGreaterThan(0.05);
  });

  test("keeps the home scene inside the viewport at phone width", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await expect(page.locator("[data-home-scene] [data-scene-layer] img")).toHaveCount(3);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight * 0.4));
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
    await expect(page.locator("[data-scene-rail]")).toBeHidden();
    // The stage covers the whole visible height while pinned, so no strip of
    // bare ground shows beneath it.
    const stage = await page
      .locator("[data-home-scene]")
      .evaluate((el) => el.getBoundingClientRect());
    expect(Math.round(stage.top)).toBe(0);
    expect(stage.height).toBeGreaterThanOrEqual(844);
    // On a narrow screen the red label sits on its own backing, which is
    // what lets the scrim over the rest of the hero be lighter there.
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(
      await page
        .locator("[data-hero-label]")
        .evaluate((el) => getComputedStyle(el).backgroundColor),
    ).toBe("rgba(0, 0, 0, 0.9)");
  });

  test("keeps the home scene on and the sections readable under reduced motion", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await expect(page.locator("video")).toHaveCount(0);
    // The photograph itself carries no animation; the plate that holds it
    // does, for every visitor (product owner, 2026-12-15).
    const image = page.locator('[data-scene-layer="far"] img');
    await expect(image).toHaveCount(1);
    expect(await image.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
    expect(await image.evaluate((el) => getComputedStyle(el).transform)).toBe("none");
    await expect(page.locator("[data-home-parallax]")).toHaveAttribute("data-scene-motion", "on");
    // The attribute is in the server's HTML, so by itself it proves little:
    // the plate is read moving, by whichever of the two drives it here.
    const farScale = () =>
      page
        .locator('[data-scene-layer="far"]')
        .evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).a);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight * 0.5));
    await expect.poll(farScale, { timeout: 8000 }).toBeGreaterThan(1.05);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.getByRole("button", { name: /Background motion/ })).toHaveCount(0);
    // The wheel is not eased: scrolling is the browser's own when asked.
    await expect(page.locator("[data-home-parallax]")).toHaveAttribute(
      "data-scene-wheel",
      "native",
    );
    await expect(page.locator("html")).not.toHaveClass(/lenis/);
    expect(await page.evaluate(() => "lenisVersion" in window)).toBe(false);
    // The sections' reveals still collapse: a section far below the fold is fully
    // opaque without scrolling to it. The nearest ancestor carrying an inline
    // style is the motion wrapper; with reduced motion there is none.
    const heading = page.getByRole("heading", { name: homepage.closing.title });
    await expect(heading).toBeVisible();
    // Hydration applies the instant reveal a frame after load, so poll briefly.
    await expect
      .poll(
        () =>
          heading.evaluate((el) => {
            let node: HTMLElement | null = el.parentElement;
            while (node && !node.getAttribute("style")) node = node.parentElement;
            return node ? getComputedStyle(node).opacity : "1";
          }),
        { timeout: 3000 },
      )
      .toBe("1");
  });

  test("keeps staff login in the footer only, still external to Render", async ({ page }) => {
    await page.goto("/about-us");
    // Round two moved it out of the utility strip and the mobile panel; the footer
    // keeps a discreet staff route, and it still leaves this host.
    const links = page.getByRole("link", { name: "Command Center login" });
    await expect(links).toHaveCount(1);
    await expect(
      page.locator("footer").getByRole("link", { name: "Command Center login" }),
    ).toHaveCount(1);
    expect(new URL((await links.first().getAttribute("href"))!).origin).toBe(RENDER_ORIGIN);
  });

  test("makes Medical Supplies a direct link and keeps the Solutions menu grouped", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "desktop navigation only");
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Primary navigation" });

    // The three store pages became anchors on 2026-09-12, so the group has no
    // children left and renders as a plain link to the page itself.
    const medicalSupplies = nav.getByRole("link", { name: "Medical Supplies" });
    await expect(medicalSupplies).toHaveCount(1);
    await expect(medicalSupplies).toHaveAttribute("href", /\/medical-supply-solutions\/?$/);
    await medicalSupplies.focus();
    await expect(page.locator("#lsh-menu-businesses")).toHaveCount(0);
    for (const gone of ["LifeSupply", "Wellmart Medical", "Balkowitsch Worldwide"]) {
      await expect(nav.getByRole("link", { name: gone, exact: true }), gone).toHaveCount(0);
    }

    // A group that still has children still opens from the keyboard, so the
    // pattern itself is intact rather than quietly removed with the menu.
    await nav.getByRole("button", { name: /Solutions menu/i }).focus();
    await page.keyboard.press("Enter");
    const solutions = page.locator("#lsh-menu-solutions");
    await expect(solutions).toBeVisible();
    expect(await solutions.locator("a").count()).toBeGreaterThan(0);
  });
  test("draws the same red line under Solutions on hover as under the other menu items", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "desktop navigation only");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/about-us");
    const nav = page.getByRole("navigation", { name: "Primary navigation" });
    const rule = (target: ReturnType<typeof nav.locator>) =>
      target.evaluate((el) => {
        const line = getComputedStyle(el, "::after");
        const box = el.getBoundingClientRect();
        return {
          width: Math.round(parseFloat(line.width)),
          label: Math.round(box.width),
          height: line.height,
          colour: line.backgroundColor,
          bottom: line.bottom,
        };
      });
    // A link, for comparison: no line at rest, the full word on hover.
    const link = nav.getByRole("link", { name: "Contact", exact: true });
    expect((await rule(link)).width).toBe(0);
    await link.hover();
    // The line takes a third of a second to arrive, so wait for it to stop.
    const settled = async (target: ReturnType<typeof nav.locator>) => {
      await expect
        .poll(
          async () => {
            const now = await rule(target);
            return now.label - now.width;
          },
          { timeout: 5000 },
        )
        .toBe(0);
      return rule(target);
    };
    const onLink = await settled(link);
    expect(onLink.width).toBeGreaterThan(40);

    // Solutions is a button with no page of its own. Its word gets the same
    // line: none at rest, the width of the word on hover, the same weight,
    // colour and place, and not under the chevron.
    const trigger = nav.getByRole("button", { name: /Solutions menu$/ });
    const word = trigger.locator("[data-nav-label]");
    await page.mouse.move(700, 600);
    await expect.poll(async () => (await rule(word)).width, { timeout: 5000 }).toBe(0);
    await trigger.hover();
    const onWord = await settled(word);
    expect(onWord.width).toBeGreaterThan(40);
    expect(onWord.height).toBe(onLink.height);
    expect(onWord.colour).toBe(onLink.colour);
    expect(onWord.bottom).toBe(onLink.bottom);
    expect(onWord.label).toBeLessThan(
      Math.round(await trigger.evaluate((el) => el.getBoundingClientRect().width)),
    );
    // The two lines sit at the same height in the header.
    const lineBottom = (target: ReturnType<typeof nav.locator>) =>
      target.evaluate((el) => Math.round(el.getBoundingClientRect().bottom));
    expect(await lineBottom(word)).toBe(await lineBottom(link));
    // Hovering still opens the menu, as before.
    await expect(trigger).toHaveAttribute("aria-expanded", "true");

    // On a Solutions page the word carries the short bar a current link
    // carries: About shows it here, Solutions on one of its own pages.
    await page.mouse.move(700, 600);
    const current = nav.getByRole("link", { name: "About", exact: true });
    await expect.poll(async () => (await rule(current)).width, { timeout: 5000 }).toBe(20);
    await page.goto("/clinic-solutions");
    await page.mouse.move(700, 600);
    await expect.poll(async () => (await rule(word)).width, { timeout: 5000 }).toBe(20);
    expect((await rule(current)).width).toBe(0);
  });

  test("opens the Solutions menu from the keyboard, with four entries and no page of its own", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "desktop navigation only");
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Primary navigation" });
    // Five primary items, in the owner's order. Solutions is a button because
    // it has no page; the other four are links.
    await expect(nav.getByRole("link", { name: "About", exact: true })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Solutions", exact: true })).toHaveCount(0);
    const trigger = nav.getByRole("button", { name: /Solutions menu$/ });
    await expect(trigger).toBeVisible();
    // It opens from the keyboard, not only on hover.
    await trigger.focus();
    await trigger.press("Enter");
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    const menu = page.locator("#lsh-menu-solutions");
    await expect(menu).toBeVisible();
    const entries = await menu
      .locator("a")
      .evaluateAll((links) => links.map((link) => link.textContent?.trim() ?? ""));
    expect(entries).toEqual([
      "Clinic Solutions",
      "Pharmacy Solutions",
      "Metabolic Health Solutions",
      "Connected Care Vision",
    ]);
    // Connected Care Vision is set apart from the three service pages by a rule (2026-09-13).
    await expect(menu.locator("li").last()).toHaveClass(/border-t/);
    // No "Overview" row, because there is nothing to overview.
    await expect(menu.getByRole("link", { name: "Overview" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
    // Investors opens on its own page under its own name, then Company News.
    const investorsTrigger = nav.getByRole("button", { name: /Investors menu$/ });
    await investorsTrigger.focus();
    await investorsTrigger.press("Enter");
    const investorsMenu = page.locator("#lsh-menu-investors");
    await expect(investorsMenu).toBeVisible();
    expect(
      await investorsMenu
        .locator("a")
        .evaluateAll((links) => links.map((link) => link.textContent?.trim() ?? "")),
    ).toEqual(["Investor Info", "Company News"]);
    // Contact is last and has no dropdown at all.
    await expect(nav.getByRole("link", { name: "Contact", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /Contact menu$/ })).toHaveCount(0);
    // And no `/solutions` page exists behind the menu.
    expect((await page.request.get("/solutions")).status()).toBe(404);
  });

  test("retires the Partners hub while both retained children keep answering", async ({ page }) => {
    const response = await page.goto("/partners");
    expect(response?.ok()).toBe(true);
    const url = new URL(page.url());
    expect(url.pathname.replace(/\/$/, "")).toBe("/contact");
    expect(url.hash).toBe("#business-inquiries");
    await expect(page.locator("#business-inquiries")).toBeVisible();
    // The hazard: every rule is exact, so retiring one child never takes a
    // sibling with it. Acquisitions is still its own page.
    const acquisitions = await page.goto("/partners/acquisitions");
    expect(acquisitions?.ok()).toBe(true);
    expect(new URL(page.url()).pathname.replace(/\/$/, "")).toBe("/partners/acquisitions");
    // Suppliers became a section of Medical Supply Solutions on 2026-09-12
    // and lands on that section, not at the top of the page.
    await page.goto("/partners/suppliers");
    expect(new URL(page.url()).pathname.replace(/\/$/, "")).toBe("/medical-supply-solutions");
    expect(new URL(page.url()).hash).toBe("#suppliers");
    await expect(page.locator("#suppliers")).toBeVisible();
    // And it keeps a prominent route in: the footer links to the section
    // rather than to the address that now redirects to it.
    await page.goto("/medical-supply-solutions");
    await expect(
      page.locator("footer").locator('a[href*="/medical-supply-solutions#suppliers"]').first(),
    ).toBeVisible();
  });

  test("lists every group and utility link in the mobile panel without a hover", async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "mobile navigation only");
    await page.goto("/");
    await page.getByRole("button", { name: "Open navigation" }).click();
    const panel = page.locator("#lsh-mobile-menu");
    // Groups are collapsed so the panel fits the screen; a child appears once its group is expanded.
    // The five primary items. Solutions has no page of its own, so its label
    // is a button that opens the group rather than a link.
    // Home left the menu on 2026-09-13; the logo is the link home.
    for (const name of ["About", "Medical Supplies", "Investors", "Contact"]) {
      await expect(panel.getByRole("link", { name, exact: true })).toBeVisible();
    }
    // Solutions has no page, so its label is a button rather than a link. It
    // keeps the same bordered chevron beside it as every other group, so the
    // rows all read the same way (product owner, 2026-09-11).
    await expect(panel.getByRole("button", { name: "Solutions", exact: true })).toBeVisible();
    await expect(panel.getByRole("link", { name: "Solutions", exact: true })).toHaveCount(0);
    // The label has the red line the other labels have, drawn out only by a
    // hover. A touch screen leaves a tapped button "hovered", and this one
    // stays on the page, so here a tap must not leave the line under it.
    const solutionsLabel = panel.getByRole("button", { name: "Solutions", exact: true });
    const lineOf = () =>
      solutionsLabel.evaluate((el) => {
        const line = getComputedStyle(el, "::after");
        return `${line.width} ${line.height} ${line.backgroundColor}`;
      });
    const aboutLine = await panel
      .getByRole("link", { name: "About", exact: true })
      .evaluate((el) => {
        const line = getComputedStyle(el, "::after");
        return `${line.height} ${line.backgroundColor}`;
      });
    expect(await lineOf()).toBe(`0px ${aboutLine}`);
    await solutionsLabel.click();
    await expect(solutionsLabel).toHaveAttribute("aria-expanded", "true");
    await page.waitForTimeout(500);
    expect(await lineOf()).toBe(`0px ${aboutLine}`);
    await solutionsLabel.click();
    await expect(solutionsLabel).toHaveAttribute("aria-expanded", "false");
    const chevrons = panel.locator('button[aria-label^="Expand"], button[aria-label^="Collapse"]');
    // One per group that has children: Solutions, and Investors, whose menu
    // is Investor Info and Company News since 2026-09-13. About lost its only
    // child on 2026-09-11 and Medical Supplies its three on 2026-09-12, so
    // both are plain links with no chevron.
    await expect(chevrons).toHaveCount(2);
    const sizes = await chevrons.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return `${Math.round(r.width)}x${Math.round(r.height)}:${getComputedStyle(el).borderTopWidth}`;
      }),
    );
    expect(new Set(sizes).size, sizes.join(" ")).toBe(1);
    await expect(panel.getByRole("link", { name: "Clinic Solutions", exact: true })).toBeHidden();
    for (const name of [
      "Medical Supplies",
      "Clinic Solutions",
      "Metabolic Health Solutions",
      "Pharmacy Solutions",
      "Connected Care Vision",
      "Investors",
      "Investor Info",
      "Company News",
      "About",
      "Contact",
      // The three store names left the panel on 2026-09-12, and the retired
      // investor pages on 2026-09-13; Acquisitions is reached from the
      // investor page, Contact and the footer rather than the menu.
      "Medical Supplies",
    ]) {
      // Collapsed rows are display:none, so the role query must include hidden nodes.
      const link = panel.getByRole("link", { name, exact: true, includeHidden: true }).first();
      if (await link.isHidden()) {
        // Expand the group that owns it through the button that controls its list.
        const id = await link.evaluate((el) => el.closest("ul")?.id ?? "");
        // Two controls open a group whose label is itself a button, so the
        // chevron is targeted by its label rather than by the list it controls.
        await panel.locator(`button[aria-controls="${id}"][aria-label]`).click();
      }
      await expect(link, name).toBeVisible();
    }
    // One group open at a time.
    await expect(panel.getByRole("button", { name: /^Collapse / })).toHaveCount(1);
  });

  test("opens the current page's group in the mobile panel and collapses the rest", async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "mobile navigation only");
    // Solutions is the one group with children since 2026-09-13, so it is the
    // group that opens for the current page.
    await page.goto("/pharmacy-solutions");
    await page.getByRole("button", { name: "Open navigation" }).click();
    const panel = page.locator("#lsh-mobile-menu");
    await expect(panel.getByRole("button", { name: "Collapse Solutions" })).toBeVisible();
    await expect(
      panel.getByRole("link", { name: "Pharmacy Solutions", exact: true }),
    ).toBeVisible();
    await expect(
      panel.getByRole("link", { name: "Pharmacy Solutions", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await expect(panel.getByRole("link", { name: "Investors", exact: true })).toHaveAttribute(
      "href",
      /^\/investor-relations\/?$/,
    );
    // Solutions has no page behind it, so its panel offers no "Overview" row.
    const solutions = panel.locator("#lsh-mobile-group-solutions");
    await expect(solutions.getByRole("link", { name: "Overview" })).toHaveCount(0);
    const entries = await solutions
      .getByRole("link")
      .evaluateAll((links) => links.map((link) => link.textContent?.trim() ?? ""));
    expect(entries).toEqual([
      "Clinic Solutions",
      "Pharmacy Solutions",
      "Metabolic Health Solutions",
      "Connected Care Vision",
    ]);
    // Investors is a group again (product owner, 2026-09-13): its first row is
    // the consolidated page under its own name, then Company News. One group
    // open at a time, so expanding it collapses Solutions.
    await panel.getByRole("button", { name: "Expand Investors" }).click();
    await expect(panel.getByRole("link", { name: "Investor Info", exact: true })).toHaveAttribute(
      "href",
      /^\/investor-relations\/?$/,
    );
    await expect(panel.getByRole("link", { name: "Company News", exact: true })).toHaveAttribute(
      "href",
      /^\/news\/?$/,
    );
    await expect(panel.getByRole("link", { name: "Pharmacy Solutions", exact: true })).toBeHidden();
  });

  test("loads nothing from YouTube until the About video is played, then embeds the privacy-enhanced player", async ({
    page,
  }) => {
    const thirdParty: string[] = [];
    page.on("request", (request) => {
      const host = new URL(request.url()).host;
      if (/youtube|ytimg|googlevideo/.test(host)) thirdParty.push(request.url());
    });
    await page.goto("/about-us");
    const play = page.getByRole("button", { name: /Watch the company introduction/i });
    await expect(play).toBeVisible();
    await expect(page.locator("iframe")).toHaveCount(0);
    expect(thirdParty).toEqual([]);
    await play.click();
    const frame = page.locator("iframe");
    await expect(frame).toHaveCount(1);
    await expect(frame).toHaveAttribute(
      "src",
      /^https:\/\/www\.youtube-nocookie\.com\/embed\/Jb3m3Nt3S50\?start=12&autoplay=1/,
    );
    await expect(frame).toHaveAttribute("title", /Who we are/);
  });

  test("shows a back-to-top control after reading down and returns to the top", async ({
    page,
  }) => {
    await page.goto("/about-us");
    const control = page.getByRole("button", { name: "Back to top" });
    await expect(control).toHaveCount(0);
    await page.evaluate(() => window.scrollTo(0, 1600));
    await expect(control).toBeVisible();
    await control.click();
    await expect.poll(() => page.evaluate(() => window.scrollY), { timeout: 4000 }).toBe(0);
    await expect(control).toHaveCount(0);
    // Focus moved to the main landmark, so the next Tab lands in the page.
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("lsh-main");
  });

  test("names the four operating brands in the footer with verified external links", async ({
    page,
  }) => {
    await page.goto("/about-us");
    const footer = page.getByRole("contentinfo");
    const hosts = await footer
      .locator('a[target="_blank"]')
      .evaluateAll((links) => links.map((link) => new URL((link as HTMLAnchorElement).href).host));
    for (const host of [
      "lifesupply.ca",
      "wellmartmedical.com",
      "www.lifesupplyclinics.com",
      "balkowitsch.com",
    ]) {
      expect(hosts, host).toContain(host);
    }
  });

  test("points every internal shell link at a route that exists", async ({ page, isMobile }) => {
    await page.goto("/");
    if (isMobile) await page.getByRole("button", { name: "Open navigation" }).click();
    const hrefs = await page
      .locator(
        'header a[href^="/"], footer a[href^="/"], nav[aria-label="Utility navigation"] a[href^="/"]',
      )
      .evaluateAll((links) =>
        Array.from(new Set(links.map((link) => (link as HTMLAnchorElement).getAttribute("href")!))),
      );
    expect(hrefs.length).toBeGreaterThan(5);
    for (const href of hrefs) {
      const response = await page.request.get(href);
      expect(response.ok(), href).toBe(true);
    }
  });

  test("gives the homepage hero and brand cards verified destinations", async ({ page }) => {
    await page.goto("/");
    const main = page.locator("main");
    // The clinic, metabolic and partner routes left the homepage on
    // 2026-09-11; the hero's two actions and the brand cards remain.
    for (const link of await main
      .getByRole("link", { name: "Investor information", exact: true })
      .all()) {
      await expect(link).toHaveAttribute("href", /^\/investor-relations\/?$/);
    } // next/link drops the trailing slash
    await expect(main.getByRole("link", { name: "Book a consultation" })).toHaveCount(0);
    await expect(main.getByRole("link", { name: "Explore partner relationships" })).toHaveCount(0);
    // Four brand cards, all external, all verified hosts. Each carries its
    // own call to action since 2026-09-12, so they are matched by destination
    // rather than by a shared "Visit" label.
    const cards = main.locator(
      'a[href^="https://lifesupply.ca"], a[href^="https://wellmartmedical.com"], a[href^="https://www.lifesupplyclinics.com"], a[href^="https://balkowitsch.com"]',
    );
    await expect(cards).toHaveCount(4);
    for (const [cta, host] of [
      ["Shop LifeSupply", "lifesupply.ca"],
      ["Shop Wellmart Medical", "wellmartmedical.com"],
      ["Explore LifeSupply Clinics", "www.lifesupplyclinics.com"],
      ["Shop Balkowitsch", "balkowitsch.com"],
    ] as const) {
      const card = main.locator("a", { hasText: cta });
      await expect(card, cta).toHaveCount(1);
      await expect(card, cta).toHaveAttribute("href", new RegExp(`^https://${host}`));
    }
  });

  test("sends the Clinics page to the Clinics site", async ({ page }) => {
    // The three store pages became profiles on Medical Supply Solutions on
    // 2026-09-12; their shop links are asserted with the stores section.
    for (const [route, host, action] of [
      ["/clinic-solutions", "www.lifesupplyclinics.com", "Book a consultation"],
    ] as const) {
      await page.goto(route);
      await expect(page.locator("h1")).toHaveCount(1);
      const primary = page.locator("main").getByRole("link", { name: action }).first();
      const href = await primary.getAttribute("href");
      expect(new URL(href!).host, route).toBe(host);
      // Every external link on a brand page stays on that brand's host or an approved channel.
      const hosts = await page
        .locator('main a[href^="https://"]')
        .evaluateAll((links) =>
          links.map((link) => new URL((link as HTMLAnchorElement).href).host),
        );
      if (route === "/clinic-solutions") {
        // The equipment section absorbed the catalogue links on 2026-09-10,
        // and the clinic-supply categories are published on LifeSupply.ca.
        // Every host must still be a registered store, not an arbitrary one.
        expect(
          hosts.every((h) => STORE_HOSTS.includes(h)),
          route,
        ).toBe(true);
        expect(new Set(hosts), route).toContain(host);
      } else {
        expect(new Set(hosts), route).toEqual(new Set([host]));
      }
    }
  });

  test("routes the three clinic needs and lets an open clinic skip construction", async ({
    page,
  }) => {
    await page.goto("/clinic-solutions");
    const main = page.locator("main");
    // Plan it: the consultation on the Clinics site. Equip it and keep it supplied: the two children.
    await expect(main.getByRole("link", { name: "Book a consultation" }).first()).toHaveAttribute(
      "href",
      "https://www.lifesupplyclinics.com/contact-us/",
    );
    // The router sends each of the three audiences to its section (page
    // redesign, 2026-09-10).
    for (const [name, anchor] of [
      ["Plan or renovate a clinic", "#planning"],
      ["Plan and quote equipment", "#equipment"],
      ["Keep a clinic supplied", "#ongoing-supplies"],
    ] as const) {
      const link = main.getByRole("link", { name }).first();
      await expect(link, name).toHaveAttribute("href", anchor);
      await expect(page.locator(anchor), anchor).toHaveCount(1);
    }
    // Stated twice and deliberately so: once where a reader has just learned
    // what the service is, and again in the supplies section in its own
    // words, because that reader is buying rather than building (round four,
    // change 5).
    const boundary = main.getByText("does not operate patient-care clinics");
    await expect(boundary).toHaveCount(2);
    await expect(boundary.first()).toBeVisible();
    await expect(page.locator("#ongoing-supplies")).toContainText(
      "takes no part in clinical decisions",
    );
    // The brand content lives on the same page.
    await expect(main.getByText("From feasibility to hand-over.")).toBeVisible();
    // The supply review reaches the corporate office from the supplies section.
    await expect(
      main.getByRole("link", { name: "Request a supply review" }).first(),
    ).toHaveAttribute("href", /^mailto:info@lifesupply\.com\?subject=/);
  });

  test("carries every consolidated address to the section that replaced it", async ({ page }) => {
    // Website consolidation, stage 1. Each retired address must arrive at a
    // section that exists, and the section must be there in the served HTML
    // rather than appearing only once JavaScript has run.
    for (const [from, path, anchor] of [
      ["/shop", "/medical-supply-solutions", "stores"],
      ["/clinic-solutions/equipment", "/clinic-solutions", "equipment"],
      ["/clinic-solutions/ongoing-supplies", "/clinic-solutions", "ongoing-supplies"],
      ["/partners/clinics", "/clinic-solutions", "collaboration"],
    ] as const) {
      const response = await page.goto(from);
      expect(response?.ok(), `${from} should resolve`).toBe(true);
      const url = new URL(page.url());
      expect(url.pathname.replace(/\/$/, ""), `${from} destination`).toBe(path);
      expect(url.hash, `${from} fragment`).toBe(`#${anchor}`);
      const target = page.locator(`#${anchor}`);
      await expect(target, `${from} target`).toHaveCount(1);
      await expect(target).toBeVisible();
    }
    // The `/partners` hazard: retiring a child must not take its siblings.
    // Acquisitions stays a page of its own; suppliers is a section now.
    const response = await page.goto("/partners/acquisitions");
    expect(response?.ok()).toBe(true);
    expect(new URL(page.url()).pathname.replace(/\/$/, "")).toBe("/partners/acquisitions");
  });

  test("routes Clinic Solutions from one control that names every section", async ({ page }) => {
    // The page asked its routing question three times before the redesign of
    // 2026-09-10: a section-navigation strip, a two-card "which do you need",
    // and a three-card "plan / equip / supply". One named landmark does it
    // now, and it still reaches all four sections.
    await page.goto("/clinic-solutions");
    const nav = page.getByRole("navigation", { name: "Choose a starting point" });
    await expect(nav).toBeVisible();
    const hrefs = await nav
      .getByRole("link")
      .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
    expect(hrefs).toEqual(["#planning", "#equipment", "#ongoing-supplies", "#collaboration"]);
    for (const href of hrefs) {
      await expect(page.locator(href!), href!).toHaveCount(1);
    }
    // And there is only one such control on the page.
    await expect(page.getByRole("navigation", { name: "On this page" })).toHaveCount(0);
    // Each route card opens on the owner's illustration, described as conceptual (2026-09-13).
    const cards = nav.locator("ol > li");
    await expect(cards).toHaveCount(3);
    for (const card of await cards.all()) {
      await expect(card.locator("img")).toHaveCount(1);
      await expect(card.locator("img")).toHaveAttribute("alt", /^Conceptual/);
    }
    // The reader who is already open must recognise themselves in the router.
    await expect(nav).toContainText("Already seeing patients");
    // The collaboration section says buying needs none of it, and every item
    // shows whether it is proposed or available.
    const collaboration = page.locator("#collaboration");
    await expect(collaboration).toContainText(/(Neither|None of it) is needed to order supplies/);
    await expect(collaboration).toContainText("Proposed");
    await expect(collaboration).toContainText(/no pilot is running today/);
  });

  test("presents Pharmacy Solutions at three levels, with one subject per conversation", async ({
    page,
  }) => {
    // Re-scoped 2026-09-13 (product owner): product access today through the
    // stores, patient-supply programs and tools in development, and specialty
    // pharmacy and compounding under evaluation, in that order, with each
    // enquiry carrying the subject of its own conversation.
    await page.goto("/pharmacy-solutions");
    const main = page.locator("main");
    await expect(
      main.getByRole("heading", {
        level: 1,
        name: "Medical supplies for your pharmacy. New ways to support your customers.",
      }),
    ).toBeVisible();
    await expect(
      main.getByText("Products are available through the operating stores."),
    ).toBeVisible();
    const mailtos = await main
      .locator('a[href^="mailto:"]')
      .evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
    const subjects = new Set(mailtos.map((href) => href.split("subject=")[1] ?? ""));
    expect([...subjects].sort()).toEqual([
      "Pharmacy%20purchasing",
      "Pharmacy%20supply%20program",
      "Strategic%20pharmacy%20opportunity",
    ]);
    for (const href of mailtos) expect(href).not.toMatch(/Metabolic/);
    // The eight explorer categories with their pictures, and the explorer itself as the destination.
    await expect(page.locator("#products li img")).toHaveCount(8);
    await expect(
      page.locator("#products").getByRole("link", { name: "Browse medical supply categories" }),
    ).toHaveAttribute("href", /\/medical-supply-solutions\/?#categories$/);
    await expect(page.locator("#relationships li")).toHaveCount(3);
    await expect(page.locator("#partner-program ol > li")).toHaveCount(4);
    await expect(
      page.locator("#partner-program").getByText("Pharmacy supply programs are not yet available."),
    ).toBeVisible();
    const tools = page.locator("#tools");
    // The fictional example is now optional, natively disclosed content.
    // Open it before judging its interactive tabs, rather than bypassing them.
    await tools.locator("details").last().locator("summary").click();
    await expect(
      tools.getByText("Illustrative portal concept — proposed capabilities").first(),
    ).toBeVisible();
    await expect(tools.getByRole("tab")).toHaveCount(3);
    await expect(tools.getByRole("group", { name: "Use" }).getByRole("button")).toHaveCount(3);
    const specialty = page.locator("#specialty");
    await expect(specialty.getByText("Under evaluation", { exact: true })).toBeVisible();
    await expect(
      specialty.getByText(
        "LifeSupply does not currently offer compounded medications or peptide-compounding services.",
      ),
    ).toBeVisible();
    await expect(main.getByText("Pharmacy-related operations, under evaluation.")).toHaveCount(0);
  });

  test("explains the Connected Care Vision with a status on every part and an interactive model", async ({
    page,
  }) => {
    await page.goto("/connected-care");
    const main = page.locator("main");
    await expect(
      main.getByRole("heading", { level: 1, name: "A vision for more connected care." }),
    ).toBeVisible();
    await expect(main.getByText("A long-term development vision.")).toBeVisible();
    // The diagram: the patient hub, four nodes with written statuses, and the
    // technology foundation. Selecting a node presses it and highlights the
    // capabilities that could support it; a capability shows its sentence;
    // Escape clears; every node's detail is a native disclosure.
    const model = page.locator("#model");
    await expect(model.getByRole("heading", { name: "Patient needs", exact: true })).toBeVisible();
    const nodeButtons = model.locator(".lsh-cc-node h3 button");
    await expect(nodeButtons).toHaveCount(4);
    for (const status of [
      "Existing operations",
      "Proposed connections",
      "Under evaluation",
      "Proposed platform",
    ]) {
      await expect(model.getByText(status, { exact: true }).first()).toBeVisible();
    }
    await expect(model.getByText("Prescription when clinically appropriate")).toBeVisible();
    await nodeButtons.first().click();
    await expect(nodeButtons.first()).toHaveAttribute("aria-pressed", "true");
    const capabilityButtons = model.locator(".lsh-cc-caps button");
    await expect(capabilityButtons).toHaveCount(4);
    await expect(capabilityButtons.nth(2)).toHaveAttribute("data-state", "highlighted");
    await capabilityButtons.nth(0).click();
    await expect(capabilityButtons.nth(0)).toHaveAttribute("aria-pressed", "true");
    await expect(nodeButtons.first()).toHaveAttribute("aria-pressed", "false");
    await expect(model.getByText("it would not decide who sees them")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(capabilityButtons.nth(0)).toHaveAttribute("aria-pressed", "false");
    await expect(model.locator(".lsh-cc-node details")).toHaveCount(4);
    await model.locator(".lsh-cc-node details summary").first().click();
    await expect(model.locator(".lsh-cc-node details").first()).toHaveAttribute("open", "");
    await expect(model.getByText("Illustrative development vision.")).toBeVisible();
    // One illustrative journey of five steps, compounding a branch off the third.
    await expect(page.locator("#example ol > li")).toHaveCount(5);
    await expect(
      page.locator("#example").getByText("Conditional branch: eligible compounding"),
    ).toBeVisible();
    await expect(
      page
        .locator("#pharmacy")
        .getByText(
          "LifeSupply does not currently offer compounded medications, peptide-compounding services, or advanced therapeutics.",
        ),
    ).toBeVisible();
    await expect(page.locator("#sequence ol > li")).toHaveCount(6);
    // The one enquiry on the page is the partner conversation.
    const mailtos = await main
      .locator('a[href^="mailto:"]')
      .evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
    expect(mailtos.length).toBeGreaterThan(0);
    for (const href of mailtos) expect(href).toMatch(/subject=Partner%20inquiry$/);
  });

  test("stays readable on Clinic Solutions with JavaScript disabled", async ({ browser }) => {
    // Scroll-revealed sections used to start at opacity 0, and framer-motion
    // writes the initial variant into the server-rendered HTML, so the whole
    // page body was invisible until a script ran. Entrances animate transform
    // only now (page redesign, 2026-09-10).
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/clinic-solutions");
    // The probes come from the content model rather than being copied into
    // this file. A hardcoded copy of a heading silently stops matching when
    // the heading is edited, and CI does not run Playwright, so nothing
    // catches it — which is exactly what happened to this test once.
    for (const probe of [
      clinics.hub.router.title,
      clinics.hub.planning.title,
      clinics.projects.title,
      clinics.equipment.title,
      clinics.ongoingSupplies.title,
      clinics.collaboration.title,
      clinics.hub.close.title,
    ]) {
      await expect(page.getByText(probe).first(), probe).toBeVisible();
    }
    await context.close();
  });

  test("names geography, currency and support in the stores section, and sells nothing", async ({
    page,
  }) => {
    // Shop & Services merged into this section on 2026-09-10; what it said
    // about geography, currency and the support boundary has to still be here.
    await page.goto("/medical-supply-solutions");
    const stores = page.locator("#stores");
    await expect(stores).toBeVisible();
    await expect(stores.getByText("Canada · CAD")).toHaveCount(2);
    await expect(stores.getByText("United States · USD")).toHaveCount(1);
    // The near-identical warnings went with the 2026-09-12 consolidation.
    // The section says it once, where a visitor is choosing a store.
    await expect(stores).toContainText("Purchases are completed on the store’s website.");
    await expect(stores).not.toContainText(/add to cart|checkout here/i);
    // The "Geography and currency" and "Support boundary" blocks came off on
    // 2026-09-12 (product owner). Every card still shows its own country and
    // currency, asserted above, and the section still says this site sells
    // nothing, so the facts survive without the two blocks.
    await expect(stores).not.toContainText("Geography and currency");
    await expect(stores).not.toContainText("Support boundary");
    await expect(page.locator("main").getByText(/add to cart/i)).toHaveCount(0);
    const hosts = await stores
      .locator('a[href^="https://"]')
      .evaluateAll((links) => links.map((link) => new URL((link as HTMLAnchorElement).href).host));
    for (const host of ["lifesupply.ca", "wellmartmedical.com", "balkowitsch.com"]) {
      expect(hosts, host).toContain(host);
    }
    // Clinic supplies and equipment keep a route in, from the professional
    // purchasing section, and it points at the section that answers it.
    await expect(
      page
        .locator("main")
        .getByRole("link", { name: /Explore clinic supplies/i })
        .first(),
    ).toHaveAttribute("href", /clinic-solutions.*ongoing-supplies/);
  });

  test("routes contact intents to verified pages or approved channels without a form", async ({
    page,
  }) => {
    await page.goto("/contact");
    const main = page.locator("main");
    await expect(main.locator("form")).toHaveCount(0);
    await expect(main.getByRole("link", { name: "Book a consultation" })).toHaveAttribute(
      "href",
      "https://www.lifesupplyclinics.com/contact-us/",
    );
    await expect(
      main.getByRole("link", { name: "Acquisition or strategic inquiry" }),
    ).toHaveAttribute("href", /^mailto:abdul@lifesupply\.com\?subject=/);
    await expect(main.getByText(/Shareholder services/)).toHaveCount(0);
    // Existing orders go to the store that took them.
    await expect(main.getByRole("link", { name: "LifeSupply support" })).toHaveAttribute(
      "href",
      "https://lifesupply.ca/contact/",
    );
  });

  test("lists eight pathways, each an information page with no purchase and the program channel", async ({
    page,
  }) => {
    await page.goto("/metabolic-health");
    const main = page.locator("main");
    // One catalogue, rendered as a table from `lg` up and as cards below it, so
    // every pathway has two link elements and eight distinct destinations
    // (round three, outcome 5). Since 2026-09-10 those destinations are
    // sections of this page rather than pages of their own.
    const kitLinks = main.locator('a[href^="#"]').filter({ hasNotText: "On this page" });
    const allHrefs = await kitLinks.evaluateAll((links) =>
      links.map((link) => (link as HTMLAnchorElement).getAttribute("href")!),
    );
    const hrefs = [...new Set(allHrefs)].filter(
      (href) => !["#pathways", "#replenishment", "#collaboration"].includes(href),
    );
    expect(hrefs).toHaveLength(8);
    for (const href of hrefs) {
      // Each one is a section on this page, present and visible.
      await expect(page.locator(href), href).toHaveCount(1);
      await expect(page.locator(href), href).toBeVisible();
    }
    await expect(main.getByText("In development").first()).toBeVisible();
    await expect(main.getByText(/add to cart|buy now/i)).toHaveCount(0);
    await expect(
      main.getByRole("link", { name: "Discuss your supply needs" }).first(),
    ).toHaveAttribute("href", /^mailto:info@lifesupply\.com\?subject=/);
  });

  test("says K03 has no store destination and keeps browse links on registered store hosts", async ({
    page,
  }) => {
    await page.goto("/metabolic-health");
    // K03 says plainly that no store carries the category, rather than
    // offering a link that goes nowhere.
    await page
      .locator("#sharps-supplies details, #diabetes-supplies details")
      .evaluateAll((els) => els.forEach((el) => ((el as HTMLDetailsElement).open = true)));
    const sharps = page.locator("#sharps-supplies");
    await expect(
      sharps.getByText(/No operating store publishes a sharps-container category/),
    ).toBeVisible();
    await expect(sharps.locator('a[href^="https://"]')).toHaveCount(0);

    const hosts = await page
      .locator('#diabetes-supplies a[href^="https://"]')
      .evaluateAll((links) => links.map((link) => new URL((link as HTMLAnchorElement).href).host));
    expect(hosts.length).toBeGreaterThan(0);
    for (const host of hosts)
      expect(["lifesupply.ca", "wellmartmedical.com", "balkowitsch.com"]).toContain(host);
  });

  test("explains replenishment without ever offering a subscription", async ({ page }) => {
    await page.goto("/metabolic-health");
    const replenishment = page.locator("#replenishment");
    await expect(replenishment).toContainText(/starter items are not refills/i);
    // The "Today / In development" pair that spelled this out was removed on
    // 2026-09-12 at the product owner's instruction. The section must
    // therefore never read as an offer on its own: no subscription, no
    // automatic shipment, and nothing to buy here.
    await expect(replenishment).not.toContainText(/subscription|auto-?ship|reminder service/i);
    await expect(replenishment).not.toContainText(/add to cart|buy now|order now/i);
    await expect(replenishment).toContainText(/Starter equipment/);
    await expect(replenishment).toContainText(/Consumables/);
  });

  test("carries every stage 2 address to the section that replaced it", async ({ page }) => {
    const KITS = [
      "glp-1-support",
      "injection-safety",
      "sharps-supplies",
      "travel-support",
      "home-monitoring",
      "diabetes-supplies",
      "clinic-injectable-supplies",
      "pharmacy-patient-support",
    ];
    const moves: [string, string, string][] = [
      ["/partners/pharmacies", "/pharmacy-solutions", "partner-program"],
      ["/metabolic-health/care-kits", "/metabolic-health", "pathways"],
      ["/metabolic-health/refills", "/metabolic-health", "replenishment"],
      ...KITS.map((slug): [string, string, string] => [
        `/metabolic-health/care-kits/${slug}`,
        "/metabolic-health",
        slug,
      ]),
    ];
    for (const [from, path, anchor] of moves) {
      const response = await page.goto(from);
      expect(response?.ok(), `${from} should resolve`).toBe(true);
      const url = new URL(page.url());
      expect(url.pathname.replace(/\/$/, ""), `${from} destination`).toBe(path);
      expect(url.hash, `${from} fragment`).toBe(`#${anchor}`);
      const target = page.locator(`#${anchor}`);
      await expect(target, `${from} target`).toHaveCount(1);
      await expect(target).toBeVisible();
    }
  });

  test("keeps every pathway whole in its section", async ({ page }) => {
    await page.goto("/metabolic-health");
    // The eight pathway pages each carried an audience, a distinction, three
    // item roles, compatibility, exclusions, store categories and FAQs.
    // Consolidation must not have quietly dropped any of them.
    for (const slug of ["glp-1-support", "diabetes-supplies", "pharmacy-patient-support"]) {
      const section = page.locator(`#${slug}`);
      await expect(section, slug).toBeVisible();
      // The name, purpose and audience are always visible; the rest is folded
      // and is opened before it is judged (round four method rule).
      await section
        .locator("details")
        .evaluateAll((els) => els.forEach((el) => ((el as HTMLDetailsElement).open = true)));
      for (const label of [
        "Who it is for",
        "Compatibility",
        "Excluded",
        "Browse related store categories",
        "Questions",
      ]) {
        await expect(
          section.getByText(label, { exact: true }).first(),
          `${slug}: ${label}`,
        ).toBeVisible();
      }
      // Item roles, each labelled. A pathway declares the roles it actually
      // has and no more: diabetes supplies has no occasional item, and
      // pharmacy patient support has no starter one. The rule is that a
      // pathway shows at least one role and that every role it shows is one
      // of the three the legend defines — not that all three are present.
      // Role names now use their readable headings, not duplicate tiny ID chips.
      const VALID = ["Starter equipment", "Consumables", "Occasional items"];
      const roles = await section
        .locator("li h5")
        .evaluateAll((els) => els.map((el) => el.textContent?.trim() ?? ""));
      const shown = roles.filter((role) => VALID.includes(role));
      expect(shown.length, `${slug} roles`).toBeGreaterThan(0);
      expect(new Set(shown).size, `${slug} roles are distinct`).toBe(shown.length);
    }
    // Nothing on the page offers a purchase. Checked as affordances rather
    // than as words: the replenishment section says there is "no subscription
    // on this site today", which is a denial and must not read as an offer.
    const main = page.locator("main");
    await expect(
      main.getByRole("button", { name: /add to cart|buy|subscribe|checkout/i }),
    ).toHaveCount(0);
    await expect(
      main.getByRole("link", { name: /add to cart|buy now|subscribe|checkout/i }),
    ).toHaveCount(0);
    await expect(main.getByText(/add to cart|buy now/i)).toHaveCount(0);
  });

  test("keeps the two retained partner pages separate from procurement", async ({ page }) => {
    await page.goto("/partners/acquisitions");
    // Boundaries blocks were internal guidance and left every page on 2026-09-09.
    await expect(page.locator("main").getByRole("heading", { name: "Boundaries" })).toHaveCount(0);
    await expect(
      page.locator("main").getByRole("link", { name: "Acquisition or strategic inquiry" }).first(),
    ).toHaveAttribute("href", /^mailto:abdul@lifesupply\.com\?subject=/);
    await page.goto("/medical-supply-solutions#suppliers");
    await expect(
      page
        .locator("main")
        .getByRole("link", { name: "Introduce your products by email", exact: true })
        .first(),
    ).toHaveAttribute("href", /^mailto:info@lifesupply\.com\?subject=/);
  });

  test("never scrolls sideways: no public page is wider than the viewport", async ({ page }) => {
    // The investor documents table needed 40rem and widened the whole news page on a
    // phone (product owner, 2026-09-09). It now stacks below md; this holds the line.
    for (const route of [
      "/",
      "/about-us",
      "/news",
      "/pharmacy-solutions",
      "/investor-relations",
      "/partners/acquisitions",
    ]) {
      await page.goto(route);
      const { scrollWidth, clientWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(scrollWidth, route).toBeLessThanOrEqual(clientWidth + 1);
    }
  });

  test("keeps investor documents at a request step with no file link, and shows the figures scoped", async ({
    page,
  }) => {
    // The directory is the investor page's materials section since 2026-09-13.
    await page.goto("/investor-relations#materials");
    const main = page.locator("main");
    await expect(
      main.getByRole("heading", { name: "Materials available to investors.", exact: true }),
    ).toBeVisible();
    const materials = page.locator("#materials");
    // Three records, each with a document-specific request and no file.
    const requests = materials.getByRole("link", { name: "Request this document" });
    await expect(requests).toHaveCount(3);
    const subjects = new Set<string>();
    for (const request of await requests.all()) {
      const href = (await request.getAttribute("href")) ?? "";
      expect(href).toMatch(/^mailto:invest@lifesupply\.com\?subject=/);
      subjects.add(href);
    }
    expect(subjects.size).toBe(3);
    await expect(materials).toContainText("May 2022");
    await expect(materials).toContainText("Historical");
    await expect(materials).not.toContainText("Not stated");
    await expect(main.locator('a[href$=".pdf"], a[download]')).toHaveCount(0);
    const general = await main.getByRole("link", { name: "Request investor materials" }).all();
    expect(general.length).toBeGreaterThan(0);
    for (const request of general) {
      await expect(request).toHaveAttribute("href", /^mailto:invest@lifesupply\.com\?subject=/);
    }
    // No financial figure anywhere on the page (product owner, 2026-09-14):
    // the section says the annual report is available to shareholders on
    // request, and its one action is that request.
    const financials = page.locator("#financial-information");
    await expect(financials).toContainText("available to shareholders on request");
    await expect(
      financials.getByRole("link", { name: "Request the annual report" }),
    ).toHaveAttribute("href", /^mailto:invest@lifesupply\.com\?subject=/);
    expect(await main.textContent()).not.toMatch(/C\$\s?\d/);
    // The expansion-strategy cover sits below the text, described as a rendering.
    await expect(financials.locator("img")).toHaveAttribute(
      "alt",
      /^Conceptual rendering of a printed report cover/,
    );
    // Market demand carries the Medical Supplies chart with its sources and
    // qualification, once, between the operating foundation and the figures.
    const market = page.locator("#market-demand");
    await expect(market).toContainText("Sources: Statistics Canada");
    await expect(market).toContainText("U.S. Census Bureau");
    await expect(market).toContainText("Projection: direction only");
    await expect(market).toContainText("not a forecast of LifeSupply’s business");
    await expect(main.getByText("Projection: direction only")).toHaveCount(1);
    expect(
      await market.evaluate(
        (el) =>
          el.compareDocumentPosition(document.querySelector("#financial-information")!) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBeTruthy();
    // The contact block's photograph is decorative: no accessible name, one per breakpoint.
    const contactImages = page.locator("#contact img");
    await expect(contactImages).toHaveCount(2);
    for (const image of await contactImages.all()) {
      await expect(image).toHaveAttribute("alt", "");
    }
    await expect(
      page.locator("#disclosures").getByText("Forward-looking statements"),
    ).toBeVisible();
    // The retired addresses land on their sections.
    for (const [from, anchor] of [
      ["/investor-relations/growth-strategy", "growth-strategy"],
      ["/investor-relations/advanced-therapeutics", "advanced-therapeutics"],
      ["/investor-relations/disclosures", "disclosures"],
    ] as const) {
      const response = await page.request.get(from, { maxRedirects: 0 });
      expect(response.status(), from).toBe(308);
      expect(response.headers()["location"], from).toBe(`/investor-relations#${anchor}`);
    }
  });

  test("shows the leader and the board on About, each profile as a dialog, and redirects the withdrawn ones", async ({
    page,
  }) => {
    await page.goto("/about-us");
    const main = page.locator("main");
    // Round three replaced the provenance note with the title itself, and the
    // internal biography-preservation note came off the page on 2026-09-12.
    await expect(main.getByText(/as published on the prior LifeSupply website/)).toHaveCount(0);
    await expect(main.getByText(/This preserved biography and title/)).toHaveCount(0);
    // One leadership section since 2026-09-12, with his full title, and Abdul
    // Ladha named once on the page rather than as both leader and director.
    await expect(
      main.getByText("Chairman & Chief Executive Officer", { exact: true }).first(),
    ).toBeVisible();
    await expect(
      main.getByRole("heading", { name: "The people guiding LifeSupply." }),
    ).toBeVisible();
    await expect(main.getByRole("heading", { name: "Our Board of Directors" })).toHaveCount(0);
    await expect(main.getByRole("heading", { level: 3, name: "Abdul Ladha" })).toHaveCount(1);
    // A card opens that person's dialog. The board cards use the short name;
    // the biography keeps the full legacy name it was published under
    // ("Barrett E.G. Sleeman, P.Eng."), so each is matched on a pattern.
    for (const [name, anchor, full] of [
      ["Abdul Ladha", "abdul-ladha", /Abdul Ladha/],
      ["Keith Dolo", "keith-dolo", /Keith Dolo/],
      ["Barrett E.G. Sleeman, P.Eng.", "barrett-sleeman", /Sleeman/],
      ["Dr. David Vogt", "david-vogt", /David Vogt/],
    ] as const) {
      const card = main.getByRole("link", { name: new RegExp(name) }).last();
      await expect(card, name).toHaveAttribute("href", `#${anchor}`);
      await expect(card.getByRole("img", { name }), name).toBeVisible();
      // Closed until its anchor is the target.
      await expect(page.locator(`#${anchor}`), anchor).toBeHidden();
      await page.goto(`/about-us#${anchor}`);
      const dialog = page.locator(`#${anchor}`);
      await expect(dialog, anchor).toBeVisible();
      await expect(dialog.getByRole("heading", { name: full }), anchor).toBeVisible();
      // The portrait and the note that dates the title travelled with the
      // biography; a legacy title must never read as a newly confirmed one.
      await expect(dialog.getByRole("img", { name: full }), anchor).toBeVisible();
      // The internal preservation note came off the page on 2026-09-12. The
      // rewritten biographies state career history in the past tense and
      // claim no role held today, so nothing is left for it to qualify.
      await expect(dialog).not.toContainText("Current roles are confirmed through the company");
      const close = dialog.getByRole("link", { name: /^Close$/ });
      await expect(close, `${anchor}: one close control`).toHaveCount(1);
      await expect(close, `${anchor}: close is in view`).toBeInViewport();
      await close.click();
      await expect(dialog, `${anchor}: closes`).toBeHidden();
      await page.goto("/about-us");
    }
    // The biography itself is in the dialog, not only the summary card.
    await page.goto("/about-us#keith-dolo");
    await expect(page.locator("#keith-dolo")).toContainText("Robert Half International");
    await page.goto("/about-us");
    await expect(main.getByText(/Ben Hastibakhsh|Margaret Clarke|John Anderson/)).toHaveCount(0);
    await expect(page.locator("h1")).toHaveCount(1);

    for (const [slug, anchor] of [
      ["/abdul-ladha", "abdul-ladha"],
      ["/keith-dolo-2", "keith-dolo"],
      ["/barrett-e-g-sleeman", "barrett-sleeman"],
      ["/david-vogt", "david-vogt"],
    ] as const) {
      const moved = await page.request.get(slug, { maxRedirects: 0 });
      expect(moved.status(), slug).toBe(308);
      expect(moved.headers()["location"], slug).toBe(`/about-us#${anchor}`);
    }
    // The ten withdrawn addresses land on About, and so does the team address.
    for (const slug of ["/john-anderson-2", "/ben-hastibakhsh", "/ross-jelveh", "/our-team"]) {
      const withdrawn = await page.request.get(slug, { maxRedirects: 0 });
      expect(withdrawn.status(), slug).toBe(308);
      expect(withdrawn.headers()["location"], slug).toMatch(/\/about-us$/);
    }
  });

  test("keeps the newsroom honest and the policy pages linked from the footer", async ({
    page,
  }) => {
    await page.goto("/news");
    const main = page.locator("main");
    // Governed sections read the Command Center published endpoints. With nothing published
    // the section is left out; when the service is unreachable it says so and is never blank
    // (website improvement program, 2026-09-09).
    for (const [heading, unavailable] of [
      ["Company news", "Company news is temporarily unavailable"],
      ["Resources", "Resources are temporarily unavailable"],
    ] as const) {
      const section = main.getByRole("heading", { level: 2, name: heading });
      if ((await section.count()) > 0) {
        await expect(main.getByText(unavailable, { exact: false })).toBeVisible();
      }
    }
    await expect(
      main.getByText(/No company news has been published|No resources have been published/),
    ).toHaveCount(0);
    await expect(main.locator('a[href^="https://"]')).toHaveCount(4);
    // An unpublished slug is a 404 when the service answers; an outage renders the unavailable page.
    const missing = await page.request.get("/news/anything");
    expect([404, 200]).toContain(missing.status());
    if (missing.status() === 200)
      expect(await missing.text()).toContain("cannot be shown right now");
    const footer = page.locator("footer");
    for (const [path, label] of [
      ["/privacy", "Privacy"],
      ["/terms", "Terms of use"],
      ["/accessibility", "Accessibility"],
    ]) {
      await expect(footer.getByRole("link", { name: label, exact: true })).toHaveAttribute(
        "href",
        new RegExp(`^${path}/?$`),
      );
    }
    await page.goto("/privacy");
    await expect(
      page.locator("main").getByText("do not set cookies", { exact: false }),
    ).toBeVisible();
  });

  test("shows governed sections as empty or unavailable, never blank, and lists no draft", async ({
    page,
  }) => {
    await page.goto("/news");
    const main = page.locator("main");
    // A governed section that fetched cleanly and returned nothing is left out rather
    // than announcing itself as empty (website improvement program, 2026-09-09). With no
    // published records the page shows the round-three corporate overview, the investor
    // documents and the historical record.
    // Announcements and the archive only since 2026-09-13: the introduction
    // came off and the investor documents moved to the investor page.
    await expect(main.getByRole("heading", { level: 2 })).toHaveText(["Historical releases"]);
    await expect(main.getByText("Investor materials", { exact: false }).first()).toBeVisible();
    await expect(
      main.getByText(/has been published on this site|have been published yet/),
    ).toHaveCount(0);
    // Nothing under "Company news" links to an item unless the read model published it.
    const items = main.locator('a[href^="/news/"]');
    const count = await items.count();
    for (let index = 0; index < count; index += 1) {
      const response = await page.request.get((await items.nth(index).getAttribute("href"))!);
      expect(response.ok()).toBe(true);
    }
    // The preview route never appears on the public site and is not reachable without a session.
    await expect(page.locator('a[href*="public-web"]')).toHaveCount(0);
    const preview = await page.request.get("/public-web-preview/anything", { maxRedirects: 0 });
    expect([307, 302, 404]).toContain(preview.status());
  });

  test("keeps the published document list fail-closed on the news page", async ({ page }) => {
    await page.goto("/news");
    const main = page.locator("main");
    // Fail-closed: with nothing published the list is left out entirely rather than
    // announcing itself as empty; an outage still says so, and neither state ever
    // links a file (website improvement program, 2026-09-09).
    const list = main.getByRole("heading", { name: "Published public documents" });
    if ((await list.count()) > 0) {
      await expect(
        main.getByText("The published document list is temporarily unavailable", { exact: false }),
      ).toBeVisible();
    }
    await expect(main.getByText("No public document has been published yet")).toHaveCount(0);
    await expect(main.locator('a[href$=".pdf"], a[download]')).toHaveCount(0);
  });

  test("marks outbound brand links with inert measurement attributes and loads no tracker or cookie", async ({
    page,
    context,
  }) => {
    await page.goto("/");
    const brandLinks = page.locator('a[data-measure="brand_destination_click"]');
    expect(await brandLinks.count()).toBeGreaterThanOrEqual(4);
    const brands = await brandLinks.evaluateAll((links) =>
      links.map((link) => link.getAttribute("data-measure-brand")),
    );
    for (const brand of ["lifesupply", "wellmart", "clinics", "balkowitsch"])
      expect(brands).toContain(brand);
    const scriptHosts = await page.evaluate(() =>
      Array.from(document.scripts)
        .map((script) => script.src)
        .filter((src) => src && !src.startsWith(location.origin)),
    );
    expect(scriptHosts).toEqual([]);
    // No cookie at all: the public host bypasses the Auth.js wrapper (D-12, Stage 9).
    expect(await context.cookies()).toEqual([]);
    await page.goto("/clinic-solutions");
    await expect(
      page.locator('a[data-measure="clinic_consultation_click"]').first(),
    ).toHaveAttribute("href", "https://www.lifesupplyclinics.com/contact-us/");
  });

  test("shows no Related link row above the footer on the program, clinic, store, and pharmacy pages", async ({
    page,
  }) => {
    // Product owner, 2026-09-09: the "Related" rows are gone from every page.
    for (const route of [
      "/metabolic-health",
      "/medical-supply-solutions",
      "/clinic-solutions",
      "/pharmacy-solutions",
    ]) {
      await page.goto(route);
      await expect(page.getByRole("region", { name: "Related" }), route).toHaveCount(0);
      await expect(page.locator("main").getByText("Related", { exact: true }), route).toHaveCount(
        0,
      );
    }
  });

  test("answers a real 404 with the public recovery page, and redirects the legacy contact address", async ({
    page,
  }) => {
    const missing = await page.goto("/no-such-page");
    expect(missing?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/does not exist on this site/);
    await expect(
      page.locator("main").getByRole("link", { name: "Contact", exact: true }),
    ).toBeVisible();
    const legacy = await page.request.get("/contact-2", { maxRedirects: 0 });
    expect(legacy.status()).toBe(308);
    expect(legacy.headers()["location"]).toMatch(/\/contact$/);
    const slashed = await page.request.get("/about-us/", { maxRedirects: 0 });
    expect(slashed.status()).toBe(308);
    expect(slashed.headers()["location"]).toMatch(/\/about-us$/);
    // Withdrawn addresses send their visitors to the replacement section.
    for (const [source, target] of [
      ["/our-operations", /\/medical-supply-solutions$/],
      ["/our-operations/lifesupply", /\/medical-supply-solutions#lifesupply$/],
      ["/our-operations/lifesupply-clinics", /\/clinic-solutions$/],
      ["/our-operations/technology-fulfilment", /\/medical-supply-solutions$/],
      ["/clinic-solutions/design-build", /\/clinic-solutions$/],
      ["/investor-relations/documents", /\/investor-relations#materials$/],
      ["/investor-relations/shareholder-services", /\/investor-relations$/],
    ] as const) {
      const withdrawn = await page.request.get(source, { maxRedirects: 0 });
      expect(withdrawn.status(), source).toBe(308);
      expect(withdrawn.headers()["location"], source).toMatch(target);
    }
  });

  test("publishes a canonical sitemap and a robots file that disallows crawling until switched on", async ({
    page,
  }) => {
    const sitemap = await page.request.get("/sitemap.xml");
    expect(sitemap.ok()).toBe(true);
    const xml = await sitemap.text();
    const locs = Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g)).map((m) => m[1]!);
    // 13 canonical URLs: the Investors consolidation retired Growth Strategy,
    // Advanced Therapeutics and Disclosures on 2026-09-13; the Medical
    // Supplies consolidation retired three store pages and the suppliers page
    // on 2026-09-12. Before that: 41, less four in stage 1, eleven in stage
    // 2, the Partners hub in stage 3, the four leadership profiles in stage
    // 4, and the team page in stage 5. Each redirects and is therefore absent
    // from the map rather than dropped. Connected Care Vision was added on
    // 2026-09-13 (product owner), the first page added since the consolidation.
    expect(locs.length).toBe(14);
    for (const retired of [
      "/shop",
      "/clinic-solutions/equipment",
      "/clinic-solutions/ongoing-supplies",
      "/partners/clinics",
      "/partners/pharmacies",
      "/metabolic-health/care-kits",
      "/metabolic-health/care-kits/glp-1-support",
      "/metabolic-health/refills",
      "/partners",
      "/abdul-ladha",
      "/keith-dolo-2",
      "/barrett-e-g-sleeman",
      "/david-vogt",
    ]) {
      expect(locs, retired).not.toContain(`https://lifesupplyhealth.com${retired}`);
    }
    for (const loc of locs) {
      // The origin itself is `https://lifesupplyhealth.com/`; every other entry is unslashed.
      expect(loc, loc).toMatch(/^https:\/\/lifesupplyhealth\.com(\/|\/[a-z0-9\-/]*[a-z0-9])$/);
      expect(loc, loc).not.toMatch(/\[|contact-2|public-web/);
    }
    const robots = await page.request.get("/robots.txt");
    expect(robots.ok()).toBe(true);
    expect((await robots.text()).replace(/\s+/g, " ")).toMatch(/User-Agent: \* Disallow: \//i);
  });

  test("carries a canonical link, social preview tags, noindex until switched on, and valid structured data", async ({
    page,
  }) => {
    await page.goto("/about-us");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      "https://lifesupplyhealth.com/about-us",
    );
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      "content",
      /og-default\.jpg$/,
    );
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await page.goto("/");
    const jsonLd = await page.locator('script[type="application/ld+json"]').first().textContent();
    const parsed = JSON.parse(jsonLd ?? "[]") as { "@type": string; name: string; url: string }[];
    expect(parsed.map((entry) => entry["@type"]).sort()).toEqual(["Organization", "WebSite"]);
    expect(parsed[0]!.url).toBe("https://lifesupplyhealth.com/");
  });

  test("never scrolls sideways at 320, 375, or 200% zoom on the principal pages", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "viewport is fixed on the mobile project");
    const routes = [
      "/",
      "/about-us",
      "/clinic-solutions",
      "/metabolic-health",
      "/pharmacy-solutions",
      "/investor-relations",
      "/contact",
      "/no-such-page",
    ];
    for (const width of [320, 375]) {
      await page.setViewportSize({ width, height: 800 });
      for (const route of routes) {
        await page.goto(route);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow, `${route} at ${width}`).toBeLessThanOrEqual(1);
      }
    }
    // Browser zoom at 200% on a 1280 px window is a 640 px CSS viewport: text must reflow, not scroll.
    await page.setViewportSize({ width: 640, height: 400 });
    for (const route of routes) {
      await page.goto(route);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${route} at 200% zoom`).toBeLessThanOrEqual(1);
    }
  });

  test("opens and closes the mobile navigation from the keyboard", async ({ page, isMobile }) => {
    test.skip(!isMobile, "mobile navigation only");
    await page.goto("/about-us");

    const toggle = page.locator('button[aria-controls="lsh-mobile-menu"]');
    await toggle.click();

    const menu = page.locator("#lsh-mobile-menu");
    await expect(menu).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");

    // Round two removed staff login from the panel; it lives only in the footer now.
    await expect(menu.getByRole("link", { name: "Command Center login" })).toHaveCount(0);
    // The panel still carries the public utility links. Shop & Services left
    // the menu on 2026-09-10 when it merged into the Medical Supplies stores
    // section, so Contact is the utility link that remains.
    await expect(menu.getByRole("link", { name: "Shop & Services" })).toHaveCount(0);
    await expect(menu.getByRole("link", { name: "Contact", exact: true })).toHaveCount(1);

    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
  });
});
