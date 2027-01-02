/**
 * Canaries for the public LifeSupply front end.
 *
 * The brief for the public site (docs/41) states rules that are easy to
 * break silently during visual work: the login must stay external to Render,
 * the proxy must keep internal paths off the public host, images must go
 * through next/image at their real size, copy must come from the content
 * model, and every route needs exactly one h1. None of those would fail a
 * type check. These assert them against the shipped source so a future
 * styling PR cannot loosen them without a deliberate edit here.
 *
 * There is no DOM test environment in this repository, so most canaries scan
 * source — the same approach the pricing canaries use. Server-rendered hero,
 * portal and supplier markup also verifies the no-JavaScript presentation.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { GraphicBackdrop } from "@/components/public-site/graphic-backdrop";
import { PublicHero } from "@/components/public-site/lifesupply-primitives";
import { HomeParallax } from "@/components/public-site/home-parallax";
import { PortalConcept } from "@/components/public-site/portal-concept";
import { SupplierMarquee } from "@/components/public-site/supplier-marquee";
import { ACTIONS } from "@/lib/public-site/actions";
import { businesses } from "@/lib/public-site/content/businesses";
import { homepage } from "@/lib/public-site/content/home";
import { SUPPLIER_LOGOS } from "@/lib/public-site/supplier-logos";
import {
  CONSOLIDATED_ROUTES,
  LIFE_SUPPLY_ROUTES,
  METABOLIC_ROUTES,
  PHARMACY_ROUTES,
  SECTION_ANCHORS,
  STAGE_3_ROUTES,
} from "@/lib/public-site/routes";
import { KIT_SLUGS } from "@/lib/public-site/content/metabolic";
import { PROFILE_ANCHORS } from "@/lib/public-site/content/team";

const ROOT = join(__dirname, "..", "..", "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const stripComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/.*$/gm, "$1");

const PUBLIC_DIR = "src/components/public-site";

/**
 * Command Center migrations added after the website stages closed. The two
 * "adds no migration file" canaries below guard the public-web stages, which
 * ship their SQL as prepared artifacts; a migration for the authenticated
 * application is a different matter and is listed here by name so the
 * guard still catches an unexpected one.
 */
const COMMAND_CENTER_MIGRATIONS_SINCE_WEBSITE_STAGES = new Set([
  // Order channel id from BigCommerce (90-day program DAT-01g, 2026-12-10).
  "20261210120000_order_channel_id",
  // Orders by store and date for the per-store period figures (DAT-01h, 2026-12-10).
  "20261210130000_orders_store_date_index",
  // Store-scoped BigCommerce source keys (DAT-01j, 2026-12-10).
  "20261210140000_store_scoped_source_keys",
  // Indexes on every column referencing product_variants (DAT-01l, 2026-12-10).
  "20261210150000_variant_reference_indexes",
  "20261211020000_drop_covered_store_indexes",
  // Orders the store no longer has are retired, never deleted (DAT-01q, 2026-12-11).
  "20261211180000_order_deleted_at",
  "20261217040000_supplier_price_update",
  "20261217060000_supplier_price_update_full_catalogue",
  "20261217110000_supplier_price_update_sheet_details",
  "20261217130000_supplier_price_send",
  "20261227100000_supplier_price_send_retry_rotation",
  "20261228100000_supplier_price_send_runs",
  "20261228120000_supplier_listing_archive",
  "20261229120000_supplier_product_create",
  "20261230120000_clinic_supply_lists",
  "20261231120000_supplier_update_verification",
  "20270101120000_supplier_product_category_filing",
  "20270102110000_publish_log_product_index",
  "20270102120000_product_studio_store_photos",
  "20270103120000_product_studio_listings",
  "20270104120000_product_studio_start_again",
  "20270105120000_product_studio_main_image_chooser",
  "20270106120000_competitor_list",
  "20270107120000_exchange_rates",
  // Marketing Intelligence data foundation (MI-01, docs/49 §4, 2026-12-31).
  "20270108120000_marketing_intelligence_foundation",
  // Product tiers A to E with approval (MI-04h, docs/49 §18, 2027-01-02).
  "20270109120000_product_tiers",
  // Product Studio publishing to BigCommerce (product owner, 2026-10-22).
  "20261022120000_product_studio_publish",
  // Product Studio batches from the products list (product owner, 2026-10-26).
  "20261026180000_product_studio_batches",
  // Product Studio main image choice (product owner, 2026-10-26).
  "20261026210000_product_studio_main_image",
  // Product Studio unattended runs (product owner, 2026-10-27).
  "20261027120000_product_studio_autopilot",
  // OpenAI is the only AI provider (product owner, 2026-10-27).
  "20261028090000_openai_only",
  // Product list filters on image count and description length (product owner, 2026-10-27).
  "20261028110000_product_image_count_description_length",
  // Product Studio report thumbnails (2026-10-28).
  "20261028150000_product_studio_report_thumbnail",
  // Product Studio seller-image search for projects with no photograph (product owner, 2026-10-28).
  "20261028180000_product_studio_competitor_images",
  // Index for the products list's default order (product owner, 2026-10-30).
  "20261030210000_products_default_list_index",
  // Index for the customers list's default order, with sorting and filters (product owner, 2026-11-02).
  "20261102230000_customers_default_list_index",
  // AI usage ledger for the daily budgets in AI Settings (product owner, 2026-11-03).
  "20261103120000_ai_usage_events",
]);

/** Every file in the public content model, for sweeps that must cover all copy. */
function publicContentFiles() {
  const dir = "src/lib/public-site/content";
  return readdirSync(join(ROOT, dir))
    .filter((file) => file.endsWith(".ts"))
    .map((file) => `${dir}/${file}`);
}

const LAYOUT = `${PUBLIC_DIR}/lifesupply-layout.tsx`;
const PAGES = `${PUBLIC_DIR}/lifesupply-pages.tsx`;
/**
 * Every page family under `pages/`, still exported through the barrel above;
 * the canaries read all of them as one source.
 *
 * Derived from the directory since 2026-09-10 rather than listed by hand. A
 * hand-written list silently stops covering a page family that is added, and
 * breaks on one that is consolidated away — neither of which should be able
 * to happen to a confidentiality sweep.
 */
function publicComponentFiles() {
  const walk = (dir: string): string[] =>
    readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory()
        ? walk(`${dir}/${entry.name}`)
        : entry.name.endsWith(".tsx")
          ? [`${dir}/${entry.name}`]
          : [],
    );
  return walk(PUBLIC_DIR).sort();
}

function publicPageFiles() {
  const dir = `${PUBLIC_DIR}/pages`;
  return readdirSync(join(ROOT, dir))
    .filter((file) => file.endsWith(".tsx"))
    .sort()
    .map((file) => `${dir}/${file}`);
}
const PAGE_FAMILIES = publicPageFiles();
const BRAND_GRID = `${PUBLIC_DIR}/brand-grid.tsx`;
const ACTION_LINK = `${PUBLIC_DIR}/action-link.tsx`;
const PRIMITIVES = `${PUBLIC_DIR}/lifesupply-primitives.tsx`;
const HERO_VIDEO = `${PUBLIC_DIR}/hero-video.tsx`;
const MOTION = `${PUBLIC_DIR}/motion.tsx`;
const SECTIONS = `${PUBLIC_DIR}/sections.tsx`;
const ACCORDION = `${PUBLIC_DIR}/accordion.tsx`;
const SCROLL_TO_TOP = `${PUBLIC_DIR}/scroll-to-top.tsx`;
const BRAND_IMAGE = `${PUBLIC_DIR}/brand-image.tsx`;
const SITE_SCREEN = `${PUBLIC_DIR}/site-screen.tsx`;
const VIDEO_EMBED = `${PUBLIC_DIR}/video-embed.tsx`;
const PARALLAX_BAND = `${PUBLIC_DIR}/parallax-band.tsx`;
const ON_THIS_PAGE = `${PUBLIC_DIR}/on-this-page.tsx`;
const CONTENT = "src/lib/public-site/lifesupply-content.ts";
// The content model is a barrel over focused modules; the routes registry
// carries the legacy-compatible route table. The module list is derived for
// the same reason the page list is.
const CONTENT_MODULES = publicContentFiles();
const ROUTES_FILE = "src/lib/public-site/routes.ts";
const PROXY = "src/proxy.ts";
const CSS = "src/styles/globals.css";

const layout = () => stripComments(read(LAYOUT));
const pages = () => [PAGES, ...PAGE_FAMILIES].map((file) => stripComments(read(file))).join("\n");
const brandGrid = () => stripComments(read(BRAND_GRID));
const actionLink = () => stripComments(read(ACTION_LINK));
const primitives = () => stripComments(read(PRIMITIVES));
const heroVideo = () => stripComments(read(HERO_VIDEO));
const motionPrimitives = () => stripComments(read(MOTION));
const sections = () => stripComments(read(SECTIONS));
const accordion = () => stripComments(read(ACCORDION));
const scrollToTop = () => stripComments(read(SCROLL_TO_TOP));
const brandImage = () => stripComments(read(BRAND_IMAGE));
const siteScreen = () => stripComments(read(SITE_SCREEN));
const videoEmbed = () => stripComments(read(VIDEO_EMBED));
const parallaxBand = () => stripComments(read(PARALLAX_BAND));
const onThisPage = () => stripComments(read(ON_THIS_PAGE));
const content = () =>
  [CONTENT, ...CONTENT_MODULES, ROUTES_FILE].map((file) => stripComments(read(file))).join("\n");
/** One function's body out of a source file, for section-scoped assertions. */
const bodyOf = (source: string, name: string): string => {
  const start = source.indexOf(`function ${name}(`);
  if (start === -1) return "";
  const rest = source.slice(start);
  const next = rest.slice(1).search(/\n(export )?function /);
  return next === -1 ? rest : rest.slice(0, next + 1);
};
const publicComponents = () => [
  layout(),
  pages(),
  primitives(),
  heroVideo(),
  motionPrimitives(),
  brandGrid(),
  actionLink(),
  sections(),
  accordion(),
  scrollToTop(),
  brandImage(),
  siteScreen(),
  videoEmbed(),
  parallaxBand(),
  onThisPage(),
];

/** Width and height from a PNG's IHDR chunk. */
function pngSize(rel: string): { width: number; height: number } {
  const bytes = readFileSync(join(ROOT, rel));
  expect(bytes.subarray(1, 4).toString(), `${rel} is not a PNG`).toBe("PNG");
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** Width and height from a JPEG's first start-of-frame marker. */
function jpegSize(rel: string): { width: number; height: number } {
  const bytes = readFileSync(join(ROOT, rel));
  expect(bytes.readUInt16BE(0).toString(16), `${rel} is not a JPEG`).toBe("ffd8");
  let offset = 2;
  while (offset < bytes.length) {
    expect(bytes[offset], `${rel}: marker expected at ${offset}`).toBe(0xff);
    const marker = bytes[offset + 1] ?? 0;
    const isStartOfFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isStartOfFrame) {
      return { height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7) };
    }
    offset += 2 + bytes.readUInt16BE(offset + 2);
  }
  throw new Error(`${rel}: no start-of-frame marker`);
}

const fileSize = (rel: string) => statSync(join(ROOT, rel)).size;

describe("the Command Center login boundary in the public UI", () => {
  it("resolves the login URL in exactly one component, and only through getCommandCenterLoginUrl()", () => {
    const calls = primitives().match(/getCommandCenterLoginUrl\(\)/g) ?? [];
    expect(calls).toHaveLength(1);
    expect(layout()).not.toContain("getCommandCenterLoginUrl(");
    expect(pages()).not.toContain("getCommandCenterLoginUrl(");
  });

  it("renders the visible login control from that one component everywhere", () => {
    // The Playwright smoke test finds this control by its accessible name.
    expect(primitives()).toContain("Command Center login");
    expect(layout()).toContain("<CommandCenterLoginLink");
    // Never a hero action: the Command Center is a management tool, not a
    // public destination (product owner, 2026-09-08). It appears only in the
    // shell's utility strip, mobile panel, and footer row.
    expect(pages()).not.toContain("<CommandCenterLoginLink");
    expect(primitives()).not.toContain('"hero"');
    expect(layout()).not.toContain("Command Center login");
    expect(pages()).not.toContain("Command Center login");
  });

  it("contains no same-host dashboard or login href anywhere in the public components", () => {
    for (const code of publicComponents()) {
      expect(code).not.toMatch(/["'`]\/dashboard/);
      expect(code).not.toMatch(/["'`]\/login/);
      expect(code).not.toMatch(/["'`]\/admin/);
    }
  });
});

describe("the proxy keeps internal paths off the public host", () => {
  const proxy = () => stripComments(read(PROXY));

  it("still detects the public host through the shared helper", () => {
    expect(proxy()).toContain('isLifeSupplyPublicHost(req.headers.get("host"))');
  });

  it("still blocks every internal path on the public host and sends visitors home", () => {
    const code = proxy();
    for (const path of ["/dashboard", "/admin", "/login", "/forgot-password", "/api/"]) {
      expect(code, path).toContain(`pathname.startsWith("${path}")`);
    }
    expect(code).toContain('NextResponse.redirect(new URL("/", origin))');
  });

  it("still leaves only the published public API and health check open", () => {
    // Stage 9 moved the literal into the allowlist module the proxy calls first.
    const publicPaths = stripComments(read("src/lib/public-site/public-paths.ts"));
    expect(publicPaths).toContain('pathname === "/api/health"');
    expect(publicPaths).toContain('pathname.startsWith("/api/public/")');
    expect(proxy()).toContain("isPublicApiPath(pathname)");
    return;
    const code = proxy();
    expect(code).toContain('pathname === "/api/health"');
    expect(code).toContain('pathname.startsWith("/api/public/")');
  });
});

describe("original assets", () => {
  it("are rendered through next/image, never a raw img tag", () => {
    for (const code of publicComponents()) {
      expect(code).not.toMatch(/<img[\s>]/);
    }
  });

  it("declares the mark at its real pixel dimensions", () => {
    // A wrong intrinsic size makes next/image reserve the wrong box and
    // shifts the layout on load. The content model is checked against the
    // PNG headers so swapping an asset without updating its size fails here.
    const c = content();
    const declared = (key: string) => Number(c.match(new RegExp(`${key}:\\s*(\\d+)`))?.[1]);
    expect({ width: declared("imageWidth"), height: declared("imageHeight") }).toEqual(
      pngSize("public/lsh/lifesupply-mark.png"),
    );
  });

  it("read those dimensions from the content model rather than hard-coding them", () => {
    expect(layout()).toContain("width={brand.imageWidth}");
    expect(layout()).toContain("height={brand.imageHeight}");
  });

  it("carries no MedDirect or Dexton material: entities, lockup, timeline, and channel withdrawn", () => {
    // Both entities are no longer operational (product owner, 2026-09-08).
    // Nothing public may name them, link to them, or render an asset that
    // shows them (the portfolio lockup and the legacy timeline graphic).
    for (const source of [content(), ...publicComponents()]) {
      expect(source).not.toMatch(/dexton|meddirect|med ?direct/i);
      expect(source).not.toMatch(
        /portfolio-lockup|operations-timeline|portfolioImage|operationsTimeline/,
      );
    }
    expect(existsSync(join(ROOT, "public/lsh/lifesupply-portfolio-lockup.png"))).toBe(false);
    expect(existsSync(join(ROOT, "public/lsh/operations-timeline.jpg"))).toBe(false);
  });
});

describe("the hero footage", () => {
  // The legacy hero video, reduced to its caption-free scenes. The budget
  // keeps the homepage's first paint honest: the poster is what shows first,
  // and the loop is fetched only after the browser has said motion is fine.
  const ASSETS = {
    webm: "public/lsh/hero/hero-loop.webm",
    mp4: "public/lsh/hero/hero-loop.mp4",
    poster: "public/lsh/hero/hero-poster.jpg",
  };

  it("ships the loop in both containers and the poster, within the byte budget", () => {
    for (const rel of Object.values(ASSETS)) expect(existsSync(join(ROOT, rel)), rel).toBe(true);
    expect(fileSize(ASSETS.webm)).toBeLessThan(2_500_000);
    expect(fileSize(ASSETS.mp4)).toBeLessThan(3_000_000);
    expect(fileSize(ASSETS.poster)).toBeLessThan(400_000);
  });

  it("declares the poster at its real pixel size and points at the shipped files", () => {
    const c = content();
    const declared = (key: string) => Number(c.match(new RegExp(`${key}:\\s*(\\d+)`))?.[1]);
    expect({ width: declared("posterWidth"), height: declared("posterHeight") }).toEqual(
      jpegSize(ASSETS.poster),
    );
    for (const rel of Object.values(ASSETS)) {
      expect(c).toContain(`"${rel.replace(/^public/, "")}"`);
    }
    // The homepage hero became a photograph on 2026-09-12 at the product
    // owner's instruction, so no page embeds the footage today. It is kept
    // declared and shipped so it can be put back without re-deriving it, and
    // nothing may render it from a path literal in the meantime.
    expect(pages()).not.toContain("<HeroVideo");
    expect(pages()).not.toContain("/lsh/hero/");
  });

  it("is decorative, silent, inline, looped, and pauses itself off screen", () => {
    const code = heroVideo();
    expect(code).toContain('aria-hidden="true"');
    expect(code).toMatch(
      /<video[\s\S]*?\bautoPlay\b[\s\S]*?\bmuted\b[\s\S]*?\bloop\b[\s\S]*?\bplaysInline\b/,
    );
    // VP9 first, H.264 fallback.
    expect(code.indexOf('type="video/webm"')).toBeLessThan(code.indexOf('type="video/mp4"'));
    // No on-screen control, by product-owner decision (2026-09-08); the
    // loop pauses itself when the hero leaves the viewport instead.
    expect(code).not.toContain("<button");
    expect(code).toContain("new IntersectionObserver(");
    expect(code).toContain("video.pause()");
  });

  it("gives reduced-motion visitors the poster only, and renders no footage on the server", () => {
    const code = heroVideo();
    expect(code).toContain("useSyncExternalStore(");
    expect(code).toContain("(prefers-reduced-motion: reduce)");
    // The server snapshot is "reduced", so the video element never reaches
    // the HTML and no bytes are requested before the preference is known.
    expect(code).toMatch(/useSyncExternalStore\([\s\S]*?\(\) => true,?\s*\)/);
    // The only effect drives the element from an observer; it writes no state.
    expect(code).not.toMatch(/useEffect\([\s\S]*?set[A-Z]\w*\(/);
  });
});

describe("motion", () => {
  it("collapses every animation for reduced-motion visitors", () => {
    const code = motionPrimitives();
    // Each exported primitive consults the preference. Count the components
    // and the calls: they must match, so a new primitive cannot skip it.
    const exported = code.match(/^export function \w+/gm) ?? [];
    // CountUp reads the preference through the hydration-safe store instead
    // (its markup depends on the value, so the server and client must agree).
    const consulted = code.match(/(?<!function )use(Hydrated)?ReducedMotion\(\)/g) ?? [];
    expect(exported.length).toBeGreaterThanOrEqual(5);
    // SpotlightCard is pointer-only decoration with no animation of its own.
    expect(consulted.length).toBe(exported.length - 1);
    // The hero entrance moved to CSS in round four, so it must collapse there
    // too rather than escaping this rule by leaving the library.
    const css = read("src/styles/globals.css");
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]{0,120}\.lsh-enter\s*\{\s*animation: none/,
    );
  });

  it("counts figures up to exactly the approved text", () => {
    // The formatted target is derived from the content string, so the number
    // a visitor ends on is the number that was approved, decimals included.
    const code = motionPrimitives();
    expect(code).toContain("latest.toFixed(decimals)");
    // The approved text stands until the count starts: on the server, for a
    // visitor without JavaScript, and under reduced motion (2026-09-13).
    expect(code).toMatch(/if \(!parsed \|\| reduce \|\| !inView\)[\s\S]*?\{value\}/);
    // A grouped figure keeps its thousands separator while it counts.
    expect(code).toContain('toLocaleString("en-CA")');
  });

  it("keeps the hero readable before any animation runs", () => {
    // Round four, change 2. The headline used to be a motion.h1 whose words
    // each began at opacity 0, and the description and actions sat in wrappers
    // that did the same. Framer-motion writes those initial styles into the
    // server-rendered HTML, so the hero was invisible until JavaScript ran.
    const code = primitives();
    // The heading is a plain h1 holding the whole title.
    expect(code).toMatch(/<h1[\s\S]{0,400}\{title\}[\s\S]{0,40}<\/h1>/);
    // Nothing in the hero is animated by the library any more.
    expect(code).not.toMatch(/<Enter\b|<HeroTitle\b/);
    expect(motionPrimitives()).not.toMatch(/export function (Enter|HeroTitle)\b/);
    // The entrance that replaced it moves the content and never hides it.
    const css = read("src/styles/globals.css");
    const entrance = css.slice(css.indexOf("@keyframes lsh-enter-rise"));
    expect(entrance.slice(0, 200)).toMatch(/transform: translateY/);
    expect(entrance.slice(0, 200)).not.toMatch(/opacity/);
  });
});

describe("brand tokens", () => {
  it("are consumed as variables — no raw hex colour survives in the public components", () => {
    for (const code of publicComponents()) {
      expect(code).not.toMatch(/#[0-9a-fA-F]{6}\b/);
      expect(code).not.toMatch(/#[0-9a-fA-F]{3}\b/);
    }
  });

  it("define the legacy palette and the rule hairlines on the scoped shell", () => {
    const css = read(CSS);
    const shell = css.slice(css.indexOf(".lsh-shell {"), css.indexOf(".lsh-shell h1"));
    for (const token of [
      "--lsh-brand-red: #de0000",
      "--lsh-red-hover: #b63737",
      "--lsh-red-on-ink:",
      "--lsh-ink: #000000",
      "--lsh-charcoal: #1d1d1d",
      "--lsh-paper: #ffffff",
      "--lsh-rule:",
      "--lsh-rule-strong:",
      "--lsh-display-font:",
      "--lsh-body-font:",
    ]) {
      expect(shell, token).toContain(token);
    }
  });

  it("shares sentence-case body typography for headings and actions, with display labels reserved for eyebrows", () => {
    const css = read(CSS);
    const declarations = (selector: string) => {
      const start = css.indexOf(`${selector} {`);
      expect(start, selector).toBeGreaterThan(-1);
      return css.slice(start, css.indexOf("}", start));
    };
    for (const selector of [".lsh-shell h4", ".lsh-display", ".lsh-action"]) {
      const block = declarations(selector);
      expect(block, selector).toContain("font-family: var(--lsh-body-font)");
      expect(block, selector).toContain("text-transform: none");
    }
    expect(css).toMatch(
      /\.lsh-shell h1,\s*\.lsh-shell h2,\s*\.lsh-shell h3,\s*\.lsh-shell h4\s*\{/,
    );
    expect(declarations(".lsh-eyebrow")).toContain("font-family: var(--lsh-display-font)");
    expect(declarations(".lsh-eyebrow")).toContain("text-transform: uppercase");
    expect(declarations(".lsh-action")).toContain("min-height: 44px");
  });

  it("draws Home as one dark scene: three plates the server leaves to the stylesheet, the copy readable over them", () => {
    // Product owner, 2026-12-11: the registered hero photograph, improved and
    // held in three depth plates, stays pinned behind the whole page. The
    // hero keeps its copy, its dark treatment and its left-heavy scrim.
    const source = bodyOf(stripComments(read(`${PUBLIC_DIR}/pages/home.tsx`)), "LifeSupplyHome");
    expect(source).toContain("<HomeParallax");
    expect(source).toContain('ground="scene"');
    expect(source).toContain('scrim="light"');
    expect(source).toContain("title={homepage.title}");
    expect(source).toContain("description={homepage.description}");
    expect(source).not.toContain("<HeroBackdrop");

    const hero = renderToStaticMarkup(
      createElement(PublicHero, {
        eyebrow: homepage.eyebrow,
        title: homepage.title,
        description: homepage.description,
        size: "home",
        scrim: "light",
        ground: "scene",
      }),
    );
    expect(hero).toMatch(/<section\b[^>]*data-public-hero/);
    expect(hero).toContain('data-hero-ground="scene"');
    expect(hero).toContain("bg-transparent");
    expect(hero).not.toContain("bg-[var(--lsh-ink)]");
    expect(hero).toContain("text-white");
    expect(hero).toContain("linear-gradient(105deg,rgba(0,0,0,");
    expect(hero.match(/<h1\b/g)).toHaveLength(1);
    expect(hero).toContain(homepage.title);
    expect(hero).toContain(homepage.description);
    expect(hero).not.toMatch(/opacity:0(?:[;"\s])|visibility:hidden/);

    // The stage as the server sends it: decorative, three plates back to
    // front, the interior keeping the hero-band marker, and no transform or
    // opacity written on any of them: the stylesheet moves them, or script
    // once it has loaded where the stylesheet cannot.
    const stage = renderToStaticMarkup(
      createElement(HomeParallax, null, createElement("p", null, "page")),
    );
    expect(stage).toMatch(/<div aria-hidden="true" data-home-scene/);
    expect(stage.match(/data-scene-layer="(far|mid|near)"/g)).toEqual([
      'data-scene-layer="far"',
      'data-scene-layer="mid"',
      'data-scene-layer="near"',
    ]);
    // The plates are generated from the hero photograph, not the photograph
    // itself, so none carries the legacy band's marker.
    expect(stage).not.toContain("data-hero-band");
    // The stage's own ground is black: the screen-blended plates need it.
    expect(stage).toMatch(/data-home-parallax[^>]*class="[^"]*bg-\[var\(--lsh-ink\)\]/);
    // The scene stores nothing, as the privacy page states of the site, and
    // offers no switch of its own (product owner, 2026-12-13). Nor does it
    // read the system's motion setting (product owner, 2026-12-15): it is on
    // for every visitor, and nothing in the component can say otherwise.
    const scene = stripComments(read(`${PUBLIC_DIR}/home-parallax.tsx`));
    expect(scene).not.toMatch(/localStorage|sessionStorage|document\.cookie|indexedDB/);
    expect(scene).not.toMatch(/Background motion|aria-pressed|SceneMotionToggle/);
    expect(scene).not.toMatch(/useReducedMotion|PrefersStill|\bactive\b/);
    // The system setting is read once, for the eased wheel alone: that
    // changes how the page scrolls, and stands down when asked.
    expect(scene.match(/useNativeWheelAsked\(\)/g)).toHaveLength(2);
    expect(scene).toContain("useEasedWheel(finePointer && !nativeWheelAsked)");
    expect(scene.match(/nativeWheelAsked/g)).toHaveLength(2);
    // The query itself is named three times: where it is defined, and in
    // the two halves of the wheel's hook. A fourth would be another reader.
    expect(scene.match(/REDUCED_MOTION_QUERY/g)).toHaveLength(3);
    expect(scene.match(/prefers-reduced-motion/g)).toHaveLength(1);
    expect(scene).toContain('data-scene-motion="on"');
    expect(scene).not.toMatch(/data-scene-motion=\{|"off"/);
    // The stylesheet's reduced-motion block clears every animation in the
    // shell with an important rule, so the scene's own rules and the home
    // hero's entrance are important too, on more specific selectors, and
    // survive it. The accessibility page states the exception.
    const sheet = read("src/styles/globals.css");
    for (const name of ["far", "mid", "near", "veil", "glow", "progress"])
      expect(sheet).toContain(`animation-name: lsh-scene-${name} !important;`);
    // Each of these matters on its own: without its flag the reduced-motion
    // block resets it, and the scene starts part-way through at the top of
    // the page, or the hero's copy arrives all at once.
    for (const declaration of [
      "animation-duration: auto !important;",
      "animation-timing-function: linear !important;",
      "animation-fill-mode: both !important;",
      "animation-timeline: --lsh-scene !important;",
      "animation-range: contain 0% contain 100% !important;",
    ])
      expect(sheet).toContain(declaration);
    expect(sheet).toMatch(
      /\.lsh-home-parallax \[data-public-hero\] \.lsh-enter \{\s*animation: lsh-enter-rise [^;]+ both !important;\s*animation-delay: var\(--lsh-enter-delay, 0s\) !important;\s*\}/,
    );
    // The red rule at the foot of the home hero draws out for everyone too.
    expect(sheet).toMatch(
      /\.lsh-home-parallax \[data-public-hero\] > \.lsh-accent-rule \{\s*transform-origin: left center;\s*animation: lsh-accent-arrive [^;]+ both !important;\s*\}/,
    );
    const policiesSource = read("src/lib/public-site/content/policies.ts");
    // The accessibility page carries the date its wording last changed, as
    // the terms page says the policy pages do.
    expect(policiesSource).toMatch(
      /const ACCESSIBILITY_EFFECTIVE = "December 15, 2026";[\s\S]*accessibility: \{[\s\S]{0,600}effective: ACCESSIBILITY_EFFECTIVE,/,
    );
    expect(policiesSource).toMatch(
      /reduced motion, with one exception: the homepage's moving background/,
    );
    // The home hero is handed nothing but its copy and its two actions.
    expect(source).not.toMatch(/SceneMotionToggle|footer=/);
    // The wheel is eased by a library fetched only when it will be used, so
    // the server render and a phone never carry it; the server render says
    // the wheel is the browser's own. The library stores nothing either,
    // and its version is pinned exactly.
    expect(scene).toMatch(/import\("lenis"\)/);
    expect(scene).not.toMatch(/from "lenis/);
    expect(stage).toContain('data-scene-wheel="native"');
    const lenis = read("node_modules/lenis/dist/lenis.mjs");
    expect(lenis).not.toMatch(
      /localStorage|sessionStorage|document\.cookie|indexedDB|fetch\(|XMLHttpRequest|sendBeacon/,
    );
    expect(JSON.parse(read("package.json")).dependencies.lenis).toMatch(/^\d+\.\d+\.\d+$/);
    expect(stage.match(/<img\b[^>]*alt=""/g)).toHaveLength(3);
    // None of the three is lazy: all are in the first view.
    expect(stage).not.toMatch(/<img\b[^>]*loading="lazy"/);
    // The server's HTML already says the scene is on, and leaves the plates
    // to the stylesheet: script writes nothing on them until it is needed.
    expect(stage).toContain('data-scene-motion="on"');
    expect(stage).not.toMatch(/data-scene-layer="[a-z]+"[^>]*style=/);
    // The progress line is drawn at no length until something drives it.
    expect(stage).toMatch(/data-scene-progress[^>]*class="[^"]*\bscale-x-0\b/);
    expect(stage.indexOf("data-home-scene")).toBeLessThan(stage.indexOf("<p>page</p>"));
  });

  it("keeps the active Medical hero dark, image-backed and server-readable", () => {
    // The owner retained the original registered imagery and dark treatment,
    // not the dormant editorial column, while keeping the enterprise copy.
    expect(pages()).not.toMatch(/treatment\s*=\s*["']editorial["']/);
    const heroes = [
      {
        name: "MedicalSupplySolutionsPage",
        source: stripComments(read(`${PUBLIC_DIR}/pages/operations.tsx`)),
        backdrop: 'media={<GraphicBackdrop graphic="suppliesFlatlay" position="80% 50%" />}',
        marker: 'data-hero-graphic="suppliesFlatlay"',
        position: "80% 50%",
        size: "page" as const,
        scrim: "standard" as const,
        copy: businesses.hub,
        copySource: "hub",
        media: createElement(GraphicBackdrop, { graphic: "suppliesFlatlay", position: "80% 50%" }),
      },
    ];
    for (const hero of heroes) {
      const source = bodyOf(hero.source, hero.name);
      expect(source, hero.name).toContain(hero.backdrop);
      expect(source, hero.name).toContain(`title={${hero.copySource}.title}`);
      expect(source, hero.name).toContain(`description={${hero.copySource}.description}`);
      const markup = renderToStaticMarkup(
        createElement(PublicHero, {
          eyebrow: hero.copy.eyebrow,
          title: hero.copy.title,
          description: hero.copy.description,
          size: hero.size,
          scrim: hero.scrim,
          media: hero.media,
        }),
      );
      expect(markup, hero.name).toMatch(/<section\b[^>]*data-public-hero/);
      expect(markup, hero.name).toContain("bg-[var(--lsh-ink)]");
      expect(markup, hero.name).toContain("text-white");
      expect(markup, hero.name).toContain("linear-gradient(105deg,rgba(0,0,0,");
      expect(markup, hero.name).not.toContain("data-editorial-hero");
      expect(markup, hero.name).toContain(hero.marker);
      expect(markup, hero.name).toContain(`object-position:${hero.position}`);
      expect(markup, hero.name).toMatch(/<div aria-hidden="true"[^>]*data-hero-(?:band|graphic)=/);
      expect(markup, hero.name).toMatch(/<img\b[^>]*alt=""/);
      expect(markup.indexOf(hero.marker), hero.name).toBeLessThan(markup.indexOf("<h1"));
      expect(markup.match(/<h1\b/g), hero.name).toHaveLength(1);
      expect(markup, hero.name).toContain(hero.copy.title);
      for (const paragraph of typeof hero.copy.description === "string"
        ? [hero.copy.description]
        : hero.copy.description) {
        expect(markup, hero.name).toContain(paragraph);
      }
      expect(markup, hero.name).not.toMatch(/opacity:0(?:[;"\s])|visibility:hidden/);
    }
  });

  it("keeps editorial heroes compact and server-readable, with illustrative media separate from the title", () => {
    const source = bodyOf(primitives(), "PublicHero");
    const editorial = source.slice(
      source.indexOf('if (treatment === "editorial")'),
      source.indexOf("\n  return (", source.indexOf('if (treatment === "editorial")')),
    );
    expect(editorial).toContain("lg:grid-cols-[1.15fr_0.85fr]");
    expect(editorial).toContain("aspect-[16/7]");
    expect(editorial).toContain("lg:aspect-[4/5]");
    expect(source).not.toMatch(/min-h-\[(?:100|90|95)(?:dvh|svh|vh)\]|min-h-screen/);
    // One hero is a viewport tall on purpose: Home's, over its pinned scene,
    // at the product owner's instruction of 2026-12-11. It is the viewport
    // less the header, it is the only one, and no page hero may follow it.
    expect(source.match(/min-h-\[calc\(100[a-z]*vh[^\]]*\)\]/g)).toEqual([
      "min-h-[calc(100svh-7.5rem)]",
    ]);
    expect(source).toMatch(/onScene\s*\?\s*"flex min-h-\[calc\(100svh-7\.5rem\)\] items-center"/);
    expect(editorial).not.toMatch(/<Reveal|<Stagger|<motion\.|opacity-0|useEffect/);
    const markup = renderToStaticMarkup(
      createElement(PublicHero, {
        treatment: "editorial",
        eyebrow: "Group",
        title: homepage.title,
        description: homepage.description,
        media: createElement("span", { "data-test-media": true }, "Illustrative media"),
      }),
    );
    expect(markup).toContain(homepage.title);
    expect(markup).toContain(homepage.description);
    expect(markup.indexOf("data-test-media")).toBeGreaterThan(markup.indexOf("</h1>"));
    expect(read(CSS)).toMatch(
      /\.lsh-shell \[data-editorial-hero\] img\s*\{[^}]*animation: none;[^}]*transform: none;/,
    );
  });
});

describe("motion and focus", () => {
  const css = () => read(CSS);

  it("keeps hover feedback for reduced-motion users and gates only the lift", () => {
    const source = css();
    const feedback = source.indexOf(".lsh-lift:hover {");
    const motionGate = source.indexOf("@media (prefers-reduced-motion: no-preference)", feedback);
    expect(feedback).toBeGreaterThan(-1);
    expect(motionGate).toBeGreaterThan(feedback);

    // The ungated block carries colour and shadow, and no transform.
    const ungated = source.slice(feedback, source.indexOf("}", feedback));
    expect(ungated).toContain("border-color");
    expect(ungated).toContain("box-shadow");
    expect(ungated).not.toContain("transform");

    // The transform lives inside the gate.
    const gated = source.slice(motionGate);
    expect(gated).toContain("transform: translateY(-4px)");
  });

  it("collapses transitions under prefers-reduced-motion: reduce", () => {
    expect(css()).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.lsh-shell \*[\s\S]*?transition-duration: 0\.01ms !important/,
    );
  });

  it("gives keyboard focus a visible ring, including on red surfaces", () => {
    const source = css();
    // Native disclosures and enhanced portal panels join the link/button ring.
    expect(source).toContain('.lsh-shell :is(a, button, summary, [role="tabpanel"]):focus-visible');
    expect(source).toMatch(
      /\.lsh-shell :is\(\.lsh-primary-action, \.lsh-on-red a, \.lsh-on-red button\):focus-visible\s*\{[^}]*outline: 3px solid var\(--lsh-paper\);[^}]*box-shadow: 0 0 0 6px var\(--lsh-brand-red\)/,
    );
  });
});

describe("document structure", () => {
  it("has a skip link that lands on the main landmark", () => {
    const code = layout();
    expect(code).toContain('href="#lsh-main"');
    expect(code).toContain('id="lsh-main"');
    expect(code).toContain("tabIndex={-1}");
    expect(code).toContain("<main");
  });

  it("marks the current route through one NavItem used by every navigation", () => {
    const code = layout();
    expect((code.match(/aria-current=\{active \? "page" : undefined\}/g) ?? []).length).toBe(1);
    // Header, mobile panel, and footer all render NavItem, never a bespoke link.
    expect((code.match(/<NavItem\b/g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(code).toContain("aria-expanded={isMenuOpen}");
    expect(code).toContain('aria-controls="lsh-mobile-menu"');
  });

  it("hides the header on scroll-down and returns it on scroll-up, honouring reduced motion", () => {
    // The LLD behaviour: sticky header, translated away while reading down,
    // back on the first upward movement. Never hidden with the menu open or
    // with keyboard focus inside it, and the transition is off under
    // prefers-reduced-motion.
    const code = layout();
    expect(code).toContain("useScrollDirection()");
    expect(code).toContain("scrollingDown && !isMenuOpen && !focusWithinHeader");
    expect(code).toContain('headerHidden ? "-translate-y-full" : "translate-y-0"');
    expect(code).toMatch(/transition-transform[^`"]*motion-reduce:transition-none/);
    expect(code).toContain("onFocusCapture=");

    const hook = read("src/lib/public-site/use-scroll-direction.ts");
    expect(hook).toContain("{ passive: true }");
    expect(hook).toContain("requestAnimationFrame(update)");
    expect(hook).toContain("if (y <= topOffset)");
  });

  it("gives navigation links the extending red underline, with the motion switched off when asked", () => {
    const code = layout();
    expect(code).toContain("hover:after:w-full");
    expect(code).toContain("after:bg-[var(--lsh-brand-red)]");
    expect(code).toContain("motion-reduce:after:transition-none");
    // Active: a short bar under the first letters; inactive: none.
    expect(code).toContain('"text-white after:w-5"');
    expect(code).toContain('"text-white/85 after:w-0 hover:text-white"');
    // Solutions is a button, having no page, and carries the same rule under
    // its word: on the desktop from a hover anywhere on the button, and in
    // the mobile panel on the label itself (product owner, 2026-12-13).
    expect(code).toContain("${NAV_RULE} group-hover/label:after:w-full");
    expect(code).toMatch(/`group\/label lsh-display /);
    expect(code.match(/\$\{NAV_RULE\}/g)).toHaveLength(3);
    // In the mobile panel the label stays put when tapped, so its line
    // extends only where the device can hover.
    expect(code).toContain("${NAV_RULE} [@media(hover:hover)]:hover:after:w-full");
  });

  it("carries no Investor information button in the header or the panel (product owner, 2026-09-09)", () => {
    const code = layout();
    expect(code).not.toContain("Investor information");
    expect(code).not.toContain("LIFE_SUPPLY_ROUTES.investorRelations");
  });

  it("renders exactly one h1 per page, and only from PublicHero", () => {
    const pageSource = pages();
    const exportedPages = (
      pageSource.match(
        /^export function \w+Page\b|^export function \w+View\b|^export function LifeSupplyHome\b/gm,
      ) ?? []
    ).length;
    const heroes = (pageSource.match(/<PublicHero\b/g) ?? []).length;
    expect(exportedPages).toBeGreaterThan(0);
    expect(heroes).toBe(exportedPages);
    expect(pageSource).not.toContain("<h1");
    expect(layout()).not.toContain("<h1");
    // Editorial and legacy treatments are exclusive branches of PublicHero;
    // count the rendered landmark, not the number of h1 literals in its source.
    const heroSource = bodyOf(primitives(), "PublicHero");
    expect(primitives().replace(heroSource, "")).not.toContain("<h1");
    for (const treatment of ["default", "editorial"] as const) {
      for (const size of ["home", "page"] as const) {
        const markup = renderToStaticMarkup(
          createElement(PublicHero, { eyebrow: "Group", title: "Public page", treatment, size }),
        );
        expect(markup.match(/<h1\b/g), `${treatment}/${size}`).toHaveLength(1);
        expect(markup).toContain("Public page</h1>");
      }
    }
    expect(motionPrimitives()).not.toContain("<motion.h1");
  });

  it("wraps every page in the shared layout", () => {
    const pageSource = pages();
    const exportedPages = (
      pageSource.match(
        /^export function \w+Page\b|^export function \w+View\b|^export function LifeSupplyHome\b/gm,
      ) ?? []
    ).length;
    expect((pageSource.match(/<LifeSupplyLayout>/g) ?? []).length).toBe(exportedPages);
  });
});

describe("routes and content governance", () => {
  it("keeps every public route file in place and pointed at the shared pages", () => {
    for (const route of [
      "src/app/page.tsx",
      "src/app/about-us/page.tsx",
      "src/app/medical-supply-solutions/page.tsx",
      "src/app/pharmacy-solutions/page.tsx",
      "src/app/investor-relations/page.tsx",
      "src/app/news/page.tsx",
      "src/app/contact/page.tsx",
      "src/app/clinic-solutions/page.tsx",
      "src/app/metabolic-health/page.tsx",
      "src/app/partners/acquisitions/page.tsx",
      // Growth Strategy, Advanced Therapeutics and Disclosures became sections
      // of the investor page on 2026-09-13; their route files are gone and
      // the addresses redirect.
      "src/app/privacy/page.tsx",
      "src/app/terms/page.tsx",
      // The three store pages and the suppliers page became sections of
      // Medical Supply Solutions on 2026-09-12; their route files are gone
      // and the addresses redirect.
      "src/app/accessibility/page.tsx",
      "src/app/news/[slug]/page.tsx",
      "src/app/resources/[slug]/page.tsx",
    ]) {
      expect(existsSync(join(ROOT, route)), route).toBe(true);
      expect(read(route), route).toContain("@/components/public-site/lifesupply-pages");
    }
  });

  it("keeps the route table unchanged", () => {
    const c = content();
    for (const path of [
      '"/"',
      '"/about-us/"',
      '"/our-operations/"',
      '"/our-team/"',
      '"/investor-relations/"',
      '"/news/"',
      '"/contact/"',
      '"/contact-2/"',
      // Retired addresses stay in the table as redirect rows, so the sitemap
      // and the menus keep being derived and no address is simply dropped.
      '"/shop/"',
      '"/partners/pharmacies/"',
      '"/metabolic-health/care-kits/"',
      '"/metabolic-health/refills/"',
      '"/clinic-solutions/equipment/"',
      '"/clinic-solutions/ongoing-supplies/"',
      '"/partners/clinics/"',
    ]) {
      expect(c, path).toContain(path);
    }
  });

  it("sources the shell and anchor-page copy from the content model, not from JSX", () => {
    // Sentences the first pass embedded in components. They now live in the
    // content model only; a component that re-embeds one fails here.
    const sentences = [
      "Corporate information, operating context, and investor resources",
      "Information on this site is current at the date published and may be updated.",
      "Health, safety, medical, and industrial supplies, sold online across Canada",
      "The scale of our operating businesses.",
      "Established in supply. Building broader capabilities.",
      "The operating websites behind the group.",
    ];
    const c = content();
    for (const sentence of sentences) {
      expect(c, sentence).toContain(sentence);
      expect(layout(), sentence).not.toContain(sentence);
      expect(pages(), sentence).not.toContain(sentence);
      expect(primitives(), sentence).not.toContain(sentence);
    }
  });
});

describe("design-pass graphics and section primitives", () => {
  it("puts a registry backdrop behind every page hero, never a raw path and never the person", () => {
    // Clinic Solutions set the pattern on 2026-09-11 with a real project
    // photograph; every other hero was a black field and a red glow. Each
    // `<PublicHero` now carries a `media` layer, and a backdrop resolves only
    // through a registry: the conceptual graphics, the project photographs,
    // the legacy About bands, or the hero footage.
    for (const name of [
      "operations",
      "pharmacy",
      "metabolic",
      "partners",
      "investors",
      "news",
      "contact",
      "policies",
      "clinic-solutions",
      "about",
      "home",
      "connected-care",
    ]) {
      const page = stripComments(read(`${PUBLIC_DIR}/pages/${name}.tsx`));
      const heroes = page.match(/<PublicHero\b/g) ?? [];
      expect(heroes.length, `${name} has a hero`).toBeGreaterThan(0);
      for (const block of page.split(/<PublicHero\b/).slice(1)) {
        // Every hero declares its backdrop before the next section opens. The
        // slice used to end at the first `/>` on its own line, which since
        // 2026-09-12 can be an action nested in the hero's `actions`
        // fragment, so it ends at the next `<section` or `</LifeSupplyLayout>`
        // instead -- still the hero's own element, never the page's.
        const end = block.search(/<section\b|<\/LifeSupplyLayout>/);
        const open = end === -1 ? block : block.slice(0, end);
        // Home's backdrop is the pinned scene behind the whole page
        // (2026-12-11): its hero declares the scene ground instead of a
        // media layer, and the page is wrapped in the scene.
        if (name === "home") {
          expect(open, "home: a hero without its scene").toContain('ground="scene"');
          expect(page, "home: no scene behind the page").toContain("<HomeParallax");
        } else {
          expect(open, `${name}: a hero without a backdrop`).toContain("media={");
        }
      }
    }
    // The scene's plates resolve through their registry, never a path literal.
    const scene = stripComments(read(`${PUBLIC_DIR}/home-parallax.tsx`));
    expect(scene).toContain("HOME_SCENE[layer]");
    expect(scene).not.toMatch(/["'`]\/lsh\//);
    const backdrop = stripComments(read(`${PUBLIC_DIR}/graphic-backdrop.tsx`));
    expect(backdrop).toContain("getGraphic(graphic)");
    expect(backdrop).toContain('aria-hidden="true"');
    expect(backdrop).not.toContain("/lsh/graphics/");
    // The Balkowitsch brand image shows a synthetic person and never stands
    // behind a page as if staff.
    for (const source of publicComponents()) {
      expect(source).not.toMatch(/GraphicBackdrop graphic="brandBalkowitsch"/);
    }
    // The Balkowitsch brand photograph shows a synthetic person packing in a
    // warehouse. Medical Supply Solutions replaced it with a product still
    // life on 2026-09-12, so this page never shows it; the shared asset is
    // untouched and still serves the pages that use it.
    const stores = stripComments(read(`${PUBLIC_DIR}/pages/operations.tsx`));
    expect(stores).toContain('getGraphic("balkowitschProducts")');
    expect(stores).not.toContain("brandBalkowitsch");
  });

  it("renders conceptual graphics only through the registry, labelled conceptual, never as a raw file path", () => {
    // The registry (graphics.ts) declares every conceptual image with its
    // real size and provenance; a page that types a /lsh/graphics/ path by
    // hand fails here. No visible caption is rendered (product owner, 2026-09-09).
    for (const code of publicComponents()) {
      expect(code).not.toContain("/lsh/graphics/");
    }
    for (const code of [pages(), sections()]) {
      expect(code).not.toMatch(/graphic=\{?"[a-z]+\.jpg/);
    }
    expect(sections()).toContain("getGraphic(");
    for (const code of publicComponents()) {
      expect(code).not.toContain("CONCEPTUAL_CAPTION");
      expect(code).not.toMatch(/<figcaption/);
      expect(code).not.toContain("Conceptual image");
    }
    const graphics = stripComments(read("src/lib/public-site/graphics.ts"));
    expect(graphics).toContain("conceptual, not operational photography");
    // Section primitives resolve icons through the registry, never an ad-hoc lucide import per page.
    expect(sections()).toContain("iconFor(icon)");
    // A page resolves its content icons through the registry: either through
    // the section primitives, or directly through `icons.ts` where the design
    // draws the glyph itself rather than boxing it (2026-09-10). What is
    // banned either way is a page reaching into lucide for a content icon.
    for (const name of [
      "home",
      "about",
      "operations",
      "clinic-solutions",
      "metabolic",
      "partners",
      "investors",
    ]) {
      const page = read(`${PUBLIC_DIR}/pages/${name}.tsx`);
      // The homepage has rendered no content icon of its own since the
      // 2026-09-11 restructure; its lucide imports are the two affordances
      // checked below, and the sections it shares with About resolve theirs
      // through the registry in `about-sections.tsx`.
      // A page that renders a content icon takes it from the shared set. Two
      // pages render none: the homepage since the 2026-09-11 restructure, and
      // Medical Supply Solutions since the 2026-09-12 consolidation, whose
      // sections are carried by photographs, rules and numerals instead.
      // Since 2026-09-13 Acquisitions renders no content icon either:
      // numerals, rules and status labels.
      // The complete enterprise refresh can use editorial rules/photographs
      // rather than content icons. A rendered content-icon primitive still
      // has to come from the shared registry-backed module.
      if (/<(?:IconBadge|CapabilityRows|Steps|EditorialRows)\b/.test(page)) {
        expect(page, name).toMatch(/@\/components\/public-site\/(sections|icons)/);
      }
      // Only interface affordances may come straight from lucide.
      const lucide = /import \{([^}]*)\} from "lucide-react"/.exec(page)?.[1] ?? "";
      const AFFORDANCES = [
        // The marker on a native disclosure, which several pages now use.
        "ChevronDown",
        "ArrowRight",
        "ArrowDown",
        "ArrowUp",
        "ExternalLink",
        "Mail",
        "MapPin",
        "Phone",
        "Play",
        "Search",
      ];
      for (const glyph of lucide
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)) {
        expect(AFFORDANCES, `${name} imports ${glyph} from lucide`).toContain(glyph);
      }
    }
  });

  it("renders the back-to-top control only once needed, returns focus to main, and honours reduced motion", () => {
    const code = scrollToTop();
    expect(code).toContain('aria-label="Back to top"');
    expect(code).toContain("if (!shown) return null;");
    expect(code).toContain('document.getElementById("lsh-main")');
    expect(code).toContain('behavior: reduce ? "auto" : "smooth"');
    expect(code).toContain("{ passive: true }");
    expect(layout()).toContain("<ScrollToTop />");
    expect(read(CSS)).toMatch(
      /@media \(prefers-reduced-motion: no-preference\)\s*\{\s*\.lsh-scroll-top/,
    );
  });

  it("keeps the accordion keyboard-operable and reduced-motion safe", () => {
    const code = accordion();
    expect(code).toContain("<button");
    expect(code).toContain("aria-expanded={expanded}");
    expect(code).toContain("aria-controls={panelId}");
    expect(code).toContain("useReducedMotion()");
    expect(sections()).toContain("motion-reduce:");
  });
});

describe("round two: qualified inquiries and policy accuracy", () => {
  it("gives pharmacy and metabolic inquiries their own subjects", () => {
    const actions = stripComments(read("src/lib/public-site/actions.ts"));
    expect(actions).toContain('"Pharmacy supply program"');
    expect(actions).toContain('"Metabolic-health supply program"');
    // The generic shared subject is gone.
    expect(actions).not.toContain('"Supply program inquiry"');
  });

  it("keeps the preparation guidance on the record and off the page, and asks for nothing sensitive", () => {
    const contact = stripComments(read("src/lib/public-site/content/contact.ts"));
    expect(contact).toContain("What to include");
    expect(contact).toContain("A first exchange is about fit");
    expect(contact).toContain("do not send health information");
    // Off the page since 2026-09-13 (product owner): the guidance, the
    // "What happens next" line and the sensitive-data notice.
    const page = stripComments(read(`${PUBLIC_DIR}/pages/contact.tsx`));
    expect(page).not.toContain("routing.guide");
    expect(page).not.toContain("routing.sensitive");
    expect(page).not.toContain("What happens next");
    // The directory's fourth cell is a registry photograph, not a blank.
    expect(page).toContain('getGraphic("facade")');
    expect(page).toContain("directoryPicture.alt");
    // Nothing personal, clinical or financial is requested.
    for (const banned of [
      /date of birth|health card|patient (name|record)|prescription number/i,
      /credit card|account number|social insurance/i,
    ]) {
      expect(contact, String(banned)).not.toMatch(banned);
    }
    // No response-time or service commitment is made.
    expect(contact).not.toMatch(/within \d+ (business )?(hours|days)|we will respond/i);
  });

  it("claims no accessibility audit it has not had, and no booking it has not made", () => {
    const policies = stripComments(read("src/lib/public-site/content/policies.ts"));
    expect(policies).toContain("has not been audited by an external accessibility reviewer");
    expect(policies).not.toMatch(/review is (scheduled|booked)|audit is (booked|scheduled)/i);
    // It states what actually runs instead.
    expect(policies).toContain("Automated accessibility checks run against every public route");
  });
});

describe("round four: consolidation, precision and available actions", () => {
  it("gives each homepage section its own job", () => {
    const home = stripComments(read("src/lib/public-site/content/home.ts"));
    // Since 2026-09-11 the homepage carries no group introduction of its own:
    // how the business fits together is the program architecture, shared with
    // About, and the corporate structure stays on About.
    expect(home).not.toContain("introduction:");
    expect(home).not.toMatch(/Four operating websites sit under one/);
    const about = stripComments(read("src/lib/public-site/content/about.ts"));
    expect(about).toContain("One parent company, three wholly-owned subsidiaries.");
    // The growth direction is stated once on the homepage, in the panels.
    expect((home.match(/growth strateg/gi) ?? []).length).toBe(0);
  });

  it("says the four categories are coordinated, never one contract or account", () => {
    const metabolic = stripComments(read("src/lib/public-site/content/metabolic.ts"));
    expect(metabolic).not.toMatch(/one commercial relationship/i);
    // Said as what each party keeps (2026-09-11) rather than as a list of
    // things that do not exist. The rule is unchanged: nothing shared, nothing
    // joined, and no proposed service without its own scope.
    expect(metabolic).toContain("keep their own ordering arrangements and accounts");
    expect(metabolic).toContain("would need its own agreed scope");
    expect(metabolic).not.toMatch(/\b(one|a single|a shared) (account|contract) (for|across)\b/i);
    // Reporting scope is stated once, the same way in both places.
    expect(metabolic).not.toMatch(/Reporting scope is not defined/i);
    expect(metabolic).not.toMatch(/status reporting/i);
  });

  it("opens the investor section with the business, not the access policy", () => {
    const investors = stripComments(read("src/lib/public-site/content/investors.ts"));
    const opening = investors.slice(0, investors.indexOf("financials:"));
    // Since 2026-09-13 the hero states the business and the plan. Since
    // 2026-09-14 (product owner) no financial figure is published anywhere on
    // the site: the annual report is available to shareholders on request.
    expect(opening).toContain("brings together online medical and home-care supply businesses");
    expect(opening).toContain("A focused plan for expansion.");
    expect(investors).not.toMatch(/C\$\s?\d/);
    expect(investors).toContain("available to shareholders on request");
    // The classification scheme is not the first thing a reader meets.
    expect(opening).not.toMatch(/disclosed information, forward-looking statements/i);
  });

  it("keeps project qualifications out of the ongoing-supplies section", () => {
    const page = stripComments(read(`${PUBLIC_DIR}/pages/clinic-solutions.tsx`));
    const start = page.indexOf("function OngoingSuppliesSection(");
    expect(start).toBeGreaterThan(-1);
    const rest = page.slice(start);
    const next = rest.slice(1).search(/\n(export )?function /);
    const supplies = next === -1 ? rest : rest.slice(0, next + 1);
    // Round four, change 5. The construction attribution and the
    // project-sequence note belong to a project this reader is not
    // undertaking, and consolidating the pages does not change that: they
    // stay in the planning section, and this one points at them.
    expect(supplies).not.toContain("<ClinicDistinction />");
    expect(supplies).not.toContain("<ConditionalClose ");
    expect(supplies).not.toContain("{clinics.postOpening}");
    expect(supplies).toContain("{page.projectPointer}");
    expect(supplies).toContain("{page.boundary}");
  });

  it("orders the milestones oldest first and marks the cumulative figure", () => {
    const about = stripComments(read("src/lib/public-site/content/about.ts"));
    expect(about).toContain("orderedMilestones");
    // Rendered through the section About shares with the homepage (2026-09-11).
    expect(stripComments(read(`${PUBLIC_DIR}/pages/about-sections.tsx`))).toContain(
      "orderedMilestones().map",
    );
    // Every entry carries a sort key, so a new one cannot land out of order.
    const entries = about.match(/date: "/g) ?? [];
    const keys = about.match(/sortKey: "/g) ?? [];
    expect(keys.length).toBe(entries.length);
    // Cumulative is never presented as a current customer count.
    expect(about).toContain("cumulatively since inception, not a count of current customers");
    expect(about).not.toMatch(/\b1 million (active|current) customers\b/i);
  });

  it("advertises no empty document category and no download that does not exist", () => {
    // The directory is the investor page's materials section since 2026-09-13.
    const investors = stripComments(read("src/lib/public-site/content/investors.ts"));
    const page = stripComments(read(`${PUBLIC_DIR}/pages/investors.tsx`));
    // The three access-class tiles are gone; one of them held nothing at all.
    expect(page).not.toContain("classes.map");
    expect(investors).toContain("nothing is downloaded directly from this page");
    // Every record still shows where it stands, and asks for the document by name.
    for (const category of ["Restricted, on request", "Historical"]) {
      expect(investors).toContain(category);
    }
    expect(investors).not.toContain("Version: Not stated");
    expect(page).not.toContain("Not stated");
  });
});

describe("round four: presentation and interaction", () => {
  it("leads with the contact choices, with no preparation guidance after them", () => {
    // The guidance sat above the choices, then below them (round four,
    // change 7), and came off the page on 2026-09-13 (product owner).
    const page = stripComments(read(`${PUBLIC_DIR}/pages/contact.tsx`));
    const choices = page.indexOf("contact.intents.map");
    expect(choices).toBeGreaterThan(-1);
    expect(page).not.toContain("contact.routing.guide");
    // The tenth cell of the nine-choice grid is a registry photograph.
    expect(page).toContain('getGraphic("suppliesAndPlans")');
  });

  it("labels every contact action with what it actually does", () => {
    const page = stripComments(read(`${PUBLIC_DIR}/pages/contact.tsx`));
    expect(page).toContain("actionBehaviour(");
    const actions = stripComments(read("src/lib/public-site/actions.ts"));
    // A mail route says a mail window opens; an external route names the host.
    expect(actions).toContain("Opens an email, subject prepared");
    expect(actions).toContain("Opens ${new URL(destination.url).hostname");
    // The opening no longer implies every route is an email.
    const contact = stripComments(read("src/lib/public-site/content/contact.ts"));
    expect(contact).not.toMatch(/Each one leads to the relevant LifeSupply page or email address/);
    expect(contact).toContain("two open a consultation page on the Clinics site");
  });

  it("never reports a copy that did not happen, and always shows the address", () => {
    const copy = stripComments(read(`${PUBLIC_DIR}/copy-email.tsx`));
    // A failed clipboard write says so rather than showing success.
    expect(copy).toMatch(/catch\s*\{[\s\S]{0,80}setState\("failed"\)/);
    expect(copy).toContain("Copy failed");
    expect(copy).toContain('role="status"');
    // The control is an addition; the address is rendered as text beside it.
    const page = stripComments(read(`${PUBLIC_DIR}/pages/contact.tsx`));
    expect(page).toMatch(/\{behaviour\.address\}[\s\S]{0,120}<CopyEmail/);
  });

  it("still renders no form and promises no delivery", () => {
    const page = stripComments(read(`${PUBLIC_DIR}/pages/contact.tsx`));
    expect(page).not.toMatch(/<form\b/);
    for (const banned of [/message sent/i, /we('ll| will) get back/i, /thank you for/i]) {
      expect(page, String(banned)).not.toMatch(banned);
    }
  });
});

describe("round three: architecture, placement and voice", () => {
  it("sets out three tiers with one status vocabulary, and separates the two pharmacy businesses", () => {
    const architecture = stripComments(read("src/lib/public-site/content/architecture.ts"));
    for (const status of ["Operating", "In development", "Under evaluation"]) {
      expect(architecture).toContain(`status: "${status}"`);
    }
    // Supplying pharmacies is in development; running one is under evaluation.
    expect(architecture).toContain("Pharmacy supply programs");
    expect(architecture).toContain("Licensed pharmacy operations");
    expect(architecture).toContain("Supplying pharmacies and running one are different businesses");
    // The section moved to About on 2026-09-12 (product owner) and renders
    // there only, with the two clarifying notes published again beneath the
    // tiers. The homepage must not carry a second copy.
    const arch = stripComments(read(`${PUBLIC_DIR}/program-architecture.tsx`));
    expect(arch).toContain("{notes ? (");
    expect(stripComments(read(`${PUBLIC_DIR}/pages/home.tsx`))).not.toContain(
      "<ProgramArchitecture",
    );
    // About tells the same three tiers as prose from 2026-09-12 (product
    // owner), so the tiers block renders nowhere. What it drew must still be
    // drawn: the two pharmacy businesses named separately, one in development
    // and one only being assessed, each with its own status.
    const aboutPage = stripComments(read(`${PUBLIC_DIR}/pages/about.tsx`));
    expect(aboutPage).not.toContain("<ProgramArchitecture");
    expect(aboutPage).toContain("{about.priorities.items.map(");
    expect(aboutPage).toContain("{about.longerTerm.items.map(");
    const aboutCopy = stripComments(read("src/lib/public-site/content/about.ts"));
    expect(aboutCopy).toContain('title: "Pharmacy Solutions"');
    expect(aboutCopy).toContain('title: "Licensed pharmacy operations"');
    expect(aboutCopy).toContain("not currently offered by LifeSupply");
    expect(aboutCopy).toContain("Medication and dispensing are outside their proposed scope.");
    // And the tiers still carry the distinction on their own: the two
    // pharmacy businesses are named, in different tiers, each with its own
    // status, so the notes explain rather than do the work.
    const inDevelopment = architecture.slice(
      architecture.indexOf('status: "In development"'),
      architecture.indexOf('status: "Under evaluation"'),
    );
    expect(inDevelopment).toContain("Pharmacy supply programs");
    expect(inDevelopment).not.toContain("Licensed pharmacy operations");
    expect(architecture.slice(architecture.indexOf('status: "Under evaluation"'))).toContain(
      "Licensed pharmacy operations",
    );
    // Nothing in development or under evaluation may read as purchasable.
    expect(architecture).toContain("Nothing here can be bought");
    expect(architecture).toContain("None is offered, licensed or operating");
    // Commerce geography is never given to the clinic business.
    expect(architecture).not.toMatch(
      /clinic[^.]{0,80}(Canada and the United States|across Canada)/i,
    );
  });

  it("puts the commercial explanation before the pathway detail it explains", () => {
    // It used to sit below the page's closing actions and disclosures.
    const page = stripComments(read(`${PUBLIC_DIR}/pages/metabolic.tsx`));
    const body = page.slice(page.indexOf("export function MetabolicHealthPage("));
    const model = body.indexOf("<SupplyModelSection");
    expect(model).toBeGreaterThan(-1);
    // It explains who buys what, so it comes before the pathways and before
    // the closing, and after the description of the offer it prices.
    expect(body.indexOf("<ValueSection />")).toBeLessThan(model);
    expect(model).toBeLessThan(body.indexOf("<PathwaysSection />"));
    expect(model).toBeLessThan(body.indexOf("<ClosingBand />"));
  });

  it("gives the investor pages a planned sequence with no date, count or target", () => {
    const investors = stripComments(read("src/lib/public-site/content/investors.ts"));
    expect(investors).toContain("execution:");
    // The four phases since 2026-09-13: Define, Pilot, Launch, Expand, each
    // with the evidence it needs before the next, and every one planned.
    for (const stage of [
      'title: "Define"',
      'title: "Pilot"',
      'title: "Launch"',
      'title: "Expand"',
    ]) {
      expect(investors).toContain(stage);
    }
    const investorsPage = stripComments(read(`${PUBLIC_DIR}/pages/investors.tsx`));
    expect(investors).toContain('statusLabel: "Planned"');
    // Every node on the stepper is labelled Planned and numbered; none is
    // drawn as reached.
    expect(investorsPage).toContain("status={ir.execution.statusLabel}");
    expect(investorsPage).toContain("{phase.index}");
    expect(investorsPage).not.toMatch(/complete|achieved|reached|done/i);
    expect(investorsPage).toContain("{phase.evidence}");
    expect(investors).toContain("How an idea becomes a working service.");
    expect(investors).toContain("rather than by dates on a calendar");
    // The status line and the capital block came off the page on 2026-09-14
    // (product owner) and stay in the model; the phases keep their Planned tags.
    expect(investorsPage).not.toContain("{ir.execution.status}");
    expect(investorsPage).not.toContain("ir.execution.capital");
    // What development would require, in kind only: no target, allocation or valuation.
    expect(investors).toContain(
      "The amount and form of any financing are not published on this site.",
    );
    expect(investors).not.toMatch(/use of (funds|proceeds)|allocat\w+ \d|\d+\s?%/i);
    // No schedule or scale target reaches the sequence.
    const execution = investors.slice(investors.indexOf("execution:"));
    expect(execution).not.toMatch(/\b\d+\s*(days?|weeks?|months?|clinics?|partners?|patients?)\b/i);
    expect(execution).not.toMatch(/\bby (Q[1-4]|20\d\d)\b/i);
  });

  it("lists the pathways once, with every name opening its own section", () => {
    // The comparison table and the eight full sections repeating it are gone
    // (2026-09-11). The rule survives in its new shape: the kit list is
    // rendered once, as cards grouped by kind; every card carries its own
    // anchor; and one compact overview links to each of them.
    const page = stripComments(read(`${PUBLIC_DIR}/pages/metabolic.tsx`));
    expect(existsSync(join(ROOT, `${PUBLIC_DIR}/pathway-comparison.tsx`))).toBe(false);
    expect((page.match(/metabolic\.kits\.(map|filter)/g) ?? []).length).toBe(1);
    expect(page).toContain("<PathwayCard key={kit.slug} kit={kit} />");
    expect(page).toContain("id={kit.slug}");
    expect(page).toContain("href={`#${kit.slug}`}");
    // The anchor sits on the visible card, never inside the folded detail, so
    // a deep link shows the pathway with JavaScript disabled.
    const card = page.slice(page.indexOf("function PathwayCard("));
    expect(card.indexOf("id={kit.slug}")).toBeLessThan(card.indexOf("<details"));
  });

  it("puts the store first on every operating-brand card, with the brand page second", () => {
    // The cards used to offer only an internal "About" link, so a visitor who
    // wanted to buy had to pass through a corporate page (round three, outcome 7).
    const page = stripComments(read(`${PUBLIC_DIR}/pages/operations.tsx`));
    // The "About <brand>" link went with the brand pages it led to on
    // 2026-09-12; their content is the profile the visitor is already
    // reading. What must survive is that buying is the card's own action and
    // that it goes to the store, not through a corporate page.
    expect(page).toContain("SHOP_ACTIONS[key]");
    expect(page).not.toContain("hub.stores.aboutLabel");
    // The three shop actions are the registry's, so the button can only ever
    // go to the store the registry publishes.
    for (const action of ["shop_lifesupply", "shop_wellmart", "shop_balkowitsch"]) {
      expect(page, action).toContain(action);
    }
    // No card-covering overlay, so both links stay reachable.
    expect(page).not.toContain("after:absolute after:inset-0");
    // The professional route says what it covers and what it does not create.
    const businesses = stripComments(read("src/lib/public-site/content/businesses.ts"));
    // The professional route is its own section since 2026-09-12, and it says
    // what to bring rather than listing what a review covers. What it must
    // still not do is promise a commercial arrangement, which the banned
    // patterns below check.
    expect(businesses).toContain("professional:");
    expect(businesses).toContain("What to bring to the conversation");
    expect(businesses).toContain(
      "Any additional purchasing or service arrangements must be agreed separately.",
    );
    for (const banned of [
      /credit terms (are|is) (available|offered)/i,
      /consolidated billing (is|are) (available|offered)/i,
      /dedicated account (manager|management)/i,
      /integrat(es|ed|ion) with your (system|ERP|practice)/i,
    ]) {
      expect(businesses, String(banned)).not.toMatch(banned);
    }
  });

  it("states the company plainly where the governed sections are empty, without restating it", () => {
    // Rather than leave a visitor nothing or invent an announcement to fill
    // the gap (round three, outcome 9).
    //
    // The rule changed shape on 2026-09-10 and got stricter. This block used
    // to restate the group, brands, footprint, scale, reported figures and
    // developing programs — six facts each of which already had an owning
    // page. Six copies of a figure is six places for it to drift, so the
    // block now orients and links, and the figures are asserted absent here
    // rather than asserted to match.
    const newsContent = stripComments(read("src/lib/public-site/content/news.ts"));
    expect(newsContent).toContain("overview:");
    expect(newsContent).toContain("LifeSupply Health Inc. is a Canadian parent company");
    for (const figure of ["C$6.75M", "C$2.20M", "C$284K"]) {
      expect(newsContent, figure).not.toContain(figure);
    }
    // The introduction came off the page on 2026-09-13 (product owner) and is
    // kept unpublished; Company News is announcements and the archive, with
    // one line pointing at the investor materials.
    const page = stripComments(read(`${PUBLIC_DIR}/pages/news.tsx`));
    expect(page).not.toContain("overview.");
    expect(page).toContain("materials.action");
    expect(newsContent).toContain('action: "about_group"');
  });

  it("carries no document or leadership provenance note in public copy", () => {
    const newsContent = stripComments(read("src/lib/public-site/content/news.ts"));
    const teamContent = stripComments(read("src/lib/public-site/content/team.ts"));
    const teamPage = stripComments(read(`${PUBLIC_DIR}/pages/team-sections.tsx`));
    // Publishing mechanics: reviewers, versions-on-approval, governed workflow.
    for (const banned of [
      /author, reviewer, and review date/i,
      /governed workflow/i,
      /once approved, with title, date, version/i,
    ]) {
      expect(newsContent, String(banned)).not.toMatch(banned);
    }
    // Where titles came from is not a fact about the company.
    expect(teamContent).not.toContain("titlesNote");
    expect(teamPage).not.toContain("titlesNote");
    expect(teamContent).not.toMatch(/as published on the prior/i);
    // The leadership title itself is stated instead.
    expect(teamContent).toContain('role: "Chairman & CEO"');
  });

  it("uses one corporate address and one parent name, as the owner confirmed", () => {
    // Product owner, 2026-09-10: the parent is LifeSupply Health Inc., and every
    // address on the site is the Surrey corporate address. WEB-01 is closed.
    const SURREY = "6911 King George Highway";
    const brand = stripComments(read("src/lib/public-site/content/brand.ts"));
    const contact = stripComments(read("src/lib/public-site/content/contact.ts"));
    const seo = stripComments(read("src/lib/public-site/seo.ts"));
    for (const [name, source] of [
      ["brand", brand],
      ["contact", contact],
      ["seo", seo],
    ] as const) {
      expect(source, name).toContain(SURREY);
    }
    expect(brand).toContain("LifeSupply Health Inc.");
    expect(seo).toContain("LifeSupply Health Inc.");
    // No second street address anywhere in the content model.
    for (const file of publicContentFiles()) {
      const text = stripComments(read(file));
      const streets = [
        ...text.matchAll(/\d{3,5}\s+[A-Z][A-Za-z]+\s+(Highway|Street|Avenue|Road|Way|Drive)/g),
      ];
      for (const match of streets) {
        expect(match[0], `${file} :: ${match[0]}`).toContain("King George Highway");
      }
      expect(text, file).not.toContain("Health Supplies Inc.");
    }
  });

  it("claims no founding investor base, because no source supports one", () => {
    // Withdrawn at the owner's direction on 2026-09-10 and replaced with the
    // group's verified acquisition history.
    const home = stripComments(read("src/lib/public-site/content/home.ts"));
    expect(home).not.toMatch(/founding investor|investment bankers|capital-market professionals/i);
    expect(home).toContain("Wellmart Health Supplies in 2020");
    expect(home).toContain("Balkowitsch Enterprises in 2023");
    expect(home).toMatch(/Canadian operating base/);
    expect(home).toMatch(/distributor relationships into the United States/);
  });

  it("draws the three card icons to the same rules as the stock set", () => {
    const custom = stripComments(read(`${PUBLIC_DIR}/custom-icons.tsx`));
    // Colour is inherited, never stored: no hex, no named colour, no fill.
    expect(custom).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(custom).not.toMatch(/(fill|stroke)="(?!none"|currentColor")[a-z]/i);
    expect(custom).toContain('stroke: "currentColor"');
    expect(custom).toContain('fill: "none"');
    // The lucide construction, so they sit beside the stock glyphs.
    expect(custom).toContain('viewBox: "0 0 24 24"');
    expect(custom).toContain("strokeLinecap");
    // No text or numerals inside an icon.
    expect(custom).not.toMatch(/<text|<tspan/);
    // Each of the three cards resolves to one of them.
    const map = stripComments(read("src/lib/public-site/icon-map.ts"));
    for (const [title, key] of [
      ["Operating businesses", "operatingBusinesses"],
      ["Partnership opportunities", "partnershipOpportunities"],
      ["Investor information", "investorInformation"],
    ]) {
      expect(map).toContain(`"${title}": "${key}"`);
    }
  });

  it("keeps internal workflow and publication language out of public copy", () => {
    const files = [...publicContentFiles(), `${PUBLIC_DIR}/pages/contact.tsx`];
    for (const file of files) {
      const text = stripComments(read(file));
      for (const banned of [
        /publication and approval workflow|approval workflow/i,
        /disclosure context/i,
        /annual-report narrative describes/i,
        /subject to update and applicable/i,
      ]) {
        expect(text, `${file} :: ${banned}`).not.toMatch(banned);
      }
      // The privacy statement has to describe the staff login the footer links
      // to; nowhere else may name the internal system.
      if (!file.endsWith("policies.ts")) {
        expect(text, `${file} :: Command Center`).not.toMatch(/Command Center/i);
      }
    }
  });
});

describe("round two: independent review corrections", () => {
  it("states no fee, price, or purchasing assurance in the commercial model", () => {
    const c = stripComments(read("src/lib/public-site/content/metabolic.ts"));
    expect(c).toContain("commercialModel");
    // No fee structure is established by any source.
    expect(c).not.toMatch(/a service fee|fee (schedule|basis|per)|priced at/i);
    expect(c).toContain("Nothing is priced.");
    // No assurance about what a buyer does or does not have to sign.
    expect(c).not.toMatch(/no (project or )?agreement is required/i);
  });

  it("promises no access to material that is not published", () => {
    const investors = stripComments(read("src/lib/public-site/content/investors.ts"));
    expect(investors).not.toMatch(/available on request|on request through/i);
    // Since 2026-09-14 no figure is published: the section offers the annual report on request and nothing more.
    expect(investors).toContain("does not publish financial figures on this site");
  });

  it("asks for nothing that identifies a person, and assures nothing about it", () => {
    const contact = stripComments(read("src/lib/public-site/content/contact.ts"));
    // The withdrawn assurance: an organization and a role can identify someone.
    expect(contact).not.toMatch(/none of them is personal or clinical information/i);
    expect(contact).not.toMatch(/commits you to anything/i);
    expect(contact).toContain("Programs in development are not currently offered.");
  });

  it("implies no account, checkout, or inventory shared between the brands", () => {
    const businesses = stripComments(read("src/lib/public-site/content/businesses.ts"));
    expect(businesses).not.toMatch(/the same account|shared (account|inventory|checkout)/i);
    // LifeSupply is not a business-only store and Wellmart is not a
    // consumer-only one. The store profiles say so in their own words since
    // 2026-09-12; this is the same rule, checked against the brand registry
    // where the profiles now live.
    const brandRegistry = stripComments(read("src/lib/public-site/brands.ts"));
    expect(brandRegistry).toContain(
      "serves individuals, caregivers, and professional buyers through one online storefront",
    );
    expect(brandRegistry).toContain(
      "serves people purchasing for home care, as well as professional buyers",
    );
  });
});

describe("round two: comparison, replenishment and motion", () => {
  it("compares all eight pathways in one place, from their own entries", () => {
    // Since 2026-09-11 the eight are explained as three kinds rather than
    // compared in a table: two care-program applications, four supporting
    // modules, two organisation-level configurations. Every pathway belongs
    // to exactly one kind, and the kinds are the ones the section names.
    const c = stripComments(read("src/lib/public-site/content/metabolic.ts"));
    expect(c).toContain('export type PathwayGroup = "program" | "module" | "configuration"');
    expect((c.match(/group: "program"/g) ?? []).length).toBe(2);
    expect((c.match(/group: "module"/g) ?? []).length).toBe(4);
    expect((c.match(/group: "configuration"/g) ?? []).length).toBe(2);
    for (const key of ["program", "module", "configuration"]) {
      expect(c).toContain(`key: "${key}"`);
    }
    // Pathways overlap on purpose; nothing may present them as exclusive.
    expect(c).toMatch(/overlap on purpose/);
    expect(c).not.toMatch(/excludes? (?:any )?other pathway|mutually exclusive/i);
    // The worked example illustrates the model and publishes no product.
    expect(c).toContain("none is published yet");
  });

  it("never blurs meaningful text into view", () => {
    const motion = stripComments(read(MOTION));
    expect(motion).not.toMatch(/filter:\s*"blur/);
    for (const code of publicComponents()) {
      expect(code).not.toMatch(/blur\(\d/);
    }
  });

  it("keeps staff login out of the utility strip and the mobile panel, and in the footer", () => {
    const code = layout();
    expect((code.match(/<CommandCenterLoginLink/g) ?? []).length).toBe(1);
    expect(code).toContain('<CommandCenterLoginLink variant="utility" />');
  });
});

describe("round two: commercial model, portfolio and editorial voice", () => {
  it("sets out the proposed model in one place, with status and provider responsibility on every row", () => {
    const c = stripComments(read("src/lib/public-site/content/metabolic.ts"));
    expect(c).toContain("commercialModel");
    // The four parts in the customer's terms (2026-09-11). The investor
    // labels - "Contracting party", "Revenue type" - left with the table.
    for (const part of [
      "Patient supplies",
      "Clinic purchasing",
      "Fulfilment",
      "Workflow support",
    ]) {
      expect(c, part).toContain(`title: "${part}"`);
    }
    expect(c).not.toMatch(/Contracting party|Revenue type/);
    // Proposed, never an offer. The "Separate arrangements" note was removed
    // from the block on 2026-09-12 (product owner) and kept unpublished, so
    // every card must carry its own status rather than leaning on that note.
    const model = stripComments(read(`${PUBLIC_DIR}/commercial-model.tsx`));
    expect(model).not.toContain("{model.note}");
    expect(model).not.toContain("Separate arrangements");
    expect(model).toContain("[model.labels.status, item.status],");
    expect(model).not.toMatch(/\$\s?\d|\b\d{1,3}\s?%/);
    // One layer. The diagram sets store purchasing against a proposed
    // service before a word is read, and each card carries what it covers,
    // who orders, the arrangement, the status, and who keeps the clinical
    // decision - each exactly once, so there is no second copy to drift.
    expect(model).toContain("<SupplyModelDiagram model={model} />");
    for (const field of [
      "item.purpose",
      "item.customer",
      "item.arrangement",
      "item.status",
      "item.retained",
    ]) {
      const hits = (model.match(new RegExp(field.replace(".", "\\."), "g")) ?? []).length;
      expect(hits, field).toBe(1);
    }
  });

  it("carries no internal editorial voice in the public copy", () => {
    const content = ["businesses", "clinics", "investors", "contact", "home"].map((n) =>
      stripComments(read(`src/lib/public-site/content/${n}.ts`)),
    );
    for (const code of content) {
      expect(code).not.toMatch(/that is a marketing direction/i);
      expect(code).not.toMatch(/the site names/i);
      expect(code).not.toMatch(/supplied (presentation|for review)/i);
    }
  });

  it("answers the five investor questions in order, on one page, with described destinations", () => {
    const page = stripComments(read(`${PUBLIC_DIR}/pages/investors.tsx`));
    expect(page).not.toContain('linkLabel: "Open"');
    // The one page since 2026-09-13, in the order an investor asks.
    const order = [
      'id="business"',
      'id="market-demand"',
      'id="financial-information"',
      'id="business-model"',
      'id="growth-strategy"',
      'id="execution"',
      'id="advanced-therapeutics"',
      'id="materials"',
      'id="contact"',
      'id="disclosures"',
    ];
    for (let index = 1; index < order.length; index += 1) {
      expect(page.indexOf(order[index]!), order[index]).toBeGreaterThan(
        page.indexOf(order[index - 1]!),
      );
    }
    const investors = stripComments(read("src/lib/public-site/content/investors.ts"));
    expect(investors).toContain("Established businesses, real customers, two markets.");
    // Market demand is the Medical Supplies market context itself, never a copy
    // that could drift: the chart and its figures come from businesses.ts.
    expect(investors).toContain("...businesses.hub.market");
    expect(investors).not.toMatch(/value: \d/);
    expect(page).toContain("<DemographicChart data={ir.market.chart} />");
    expect(investors).toContain("A business that earns today, with room to grow.");
    expect(investors).toContain("Grow the core business. Extend the customer relationship.");
    expect(investors).toContain("Additional healthcare capabilities under evaluation.");
    expect(investors).toContain("Materials available to investors.");
    // No figure, no counter, and no chart drawn from one period: the annual
    // report is requested from the section instead.
    expect(page).not.toMatch(/currentReport|highlights|EditorialStat/);
    expect(page).toContain("action={ir.financials.action as ActionKey}");
    expect(page).not.toMatch(/CountUp|<Chart|recharts/);
    // Repeat purchasing is never contracted revenue; no fee is assumed.
    expect(investors).toContain("different from contractual recurring revenue");
    expect(investors).not.toMatch(/subscription revenue|recurring revenue of|portal fee(s)? of/i);
  });
});

describe("round two: cross-page factual consistency", () => {
  it("confines clinic services to British Columbia everywhere, and never to the group's commerce geography", () => {
    const content = ["home", "about", "clinics", "businesses"].map((name) =>
      stripComments(read(`src/lib/public-site/content/${name}.ts`)),
    );
    for (const code of content) {
      // A clinic service must never be placed across Canada and the United States.
      expect(code).not.toMatch(
        /clinic[^.]{0,80}(planning|design|build|construction|fit-out)[^.]{0,80}(Canada and the United States|United States)/i,
      );
    }
  });

  it("publishes no financial figure anywhere, and points shareholders to the annual report", () => {
    // Until 2026-09-13 three reported figures were published with their basis.
    // On 2026-09-14 the product owner withdrew every financial figure and
    // highlight from the site: the annual report is available to shareholders
    // on request, and that is all the site says about results.
    for (const name of [
      "investors",
      "about",
      "home",
      "news",
      "businesses",
      "partners",
      "pharmacy",
      "connected-care",
    ]) {
      const code = stripComments(read(`src/lib/public-site/content/${name}.ts`));
      expect(code, name).not.toMatch(/C\$\s?\d/);
      expect(code, name).not.toMatch(/\b(net sales|gross profit|net income|EBITDA)\b[^.]{0,40}\d/i);
    }
    const investors = stripComments(read("src/lib/public-site/content/investors.ts"));
    expect(investors).toContain("available to shareholders on request");
    expect(investors).toContain('action: "request_annual_report"');
    expect(investors).not.toMatch(/Financial Highlights/i);
  });

  it("publishes the verified corporate structure once, and keeps brands distinct from it", () => {
    const contact = stripComments(read("src/lib/public-site/content/contact.ts"));
    const about = stripComments(read("src/lib/public-site/content/about.ts"));
    const page = stripComments(read(`${PUBLIC_DIR}/pages/contact.tsx`));
    expect(page).not.toContain("LifeSupply public subsidiaries");
    // The three subsidiaries the consolidated statements set out. Contact
    // still names them, because a visitor here is deciding who to write to.
    for (const entity of [
      "Wellmart Health Supplies Ltd.",
      "LifeSupply US, Inc.",
      "Balkowitsch Enterprises Inc.",
    ]) {
      expect(contact, entity).toContain(entity);
      expect(about, entity).toContain(entity);
    }
    // The explanation of the structure moved to About on 2026-09-10 and is
    // told once. Brand architecture is never equated with legal structure,
    // wherever it is told.
    expect(about).toContain("a brand name and a company name are not the same thing");
    expect(contact).not.toContain("a brand name and a company name are not the same thing");
    expect(contact).toContain("About sets out how the structure");
    for (const source of [contact, about]) {
      expect(source).not.toMatch(/four (brands|businesses) are (the )?(subsidiaries|companies)/i);
    }
    // The basis is stated once, on the page that tells the structure. Contact
    // states no basis of its own, so the two cannot be read as different
    // vintages of the same fact.
    // The structure carries its date so a reader knows how current it is.
    // It no longer cites the document it came from: that is provenance, and
    // provenance lives in the claim register, not on a page (owner's standing
    // voice instruction; independent review, 2026-09-10).
    expect(about).toContain("as at December 31, 2025");
    for (const source of [about, contact]) {
      expect(source).not.toContain("consolidated financial statements for the year ended");
    }
  });

  it("publishes nothing from the confidential financing materials", () => {
    // The August 25, 2026 expansion materials are accredited-investor documents
    // marked private and confidential. Their financing terms, forward projections,
    // acquisition pipeline and listing plans stay out of public copy entirely.
    const banned = [
      /\$4\.2\s?(million|M)\b/i,
      /\bwarrants?\b/i,
      /29\.74M|29,740,000/,
      /\bCSE\b|initial public offering|\bIPO\b/i,
      /Year 5|base[- ]case/i,
      // The Year 5 revenue split and its components.
      /\$25\.4M|\$25M|\$8\.6M|\$9\.2M|\$7\.6M|\$2\.00M|\$1\.75M|\$0\.45M/,
      /liquidity event|acquisition pipeline|acquisition targets?\b/i,
      /2\.70M|investor loan/i,
      // Naming peptide research as an option under evaluation is approved copy;
      // attaching revenue, upside or licensing income to it is not.
      /peptide[^.]{0,60}(revenue|upside|projection|forecast)/i,
      /R&D licensing/i,
    ];
    for (const file of publicContentFiles()) {
      const text = stripComments(read(file));
      for (const pattern of banned) {
        expect(text, `${file} :: ${pattern}`).not.toMatch(pattern);
      }
    }
  });
});

describe("public inquiry routing", () => {
  it("renders no form on the public site and never claims a submission succeeded", () => {
    // The public surface is database-free and the proxy blocks /api/ on the public
    // host, so there is no approved delivery path. The verified mail routes are the
    // mechanism; a form that cannot deliver is never rendered, and no success state
    // exists to be shown falsely (website improvement program, 2026-09-09).
    for (const code of publicComponents()) {
      expect(code).not.toContain("<InquiryForm");
      expect(code).not.toMatch(/<form[\s>]/);
      expect(code).not.toMatch(/thank you|message sent|we will respond within/i);
    }
  });

  it("gives every inquiry channel a routable subject and asks for no sensitive data", () => {
    const actions = stripComments(read("src/lib/public-site/actions.ts"));
    expect(actions).toContain("subject?: string");
    expect(actions).toContain("encodeURIComponent(destination.subject)");
    const contact = stripComments(read("src/lib/public-site/content/contact.ts"));
    expect(contact).toContain("do not send health information");
    for (const banned of [
      /health card|patient (name|record)|prescription number/i,
      /date of birth|social insurance|credit card|account number/i,
    ]) {
      expect(contact, String(banned)).not.toMatch(banned);
    }
  });
});

describe("Stage 2 registries and navigation", () => {
  it("resolves every external destination through the registries, never in a component", () => {
    // Store, brand, and channel destinations live in brands.ts, actions.ts,
    // and the content model. A component that types an https:// or a mail
    // address by hand fails here.
    for (const code of publicComponents()) {
      expect(code).not.toMatch(/https?:\/\//);
      expect(code).not.toMatch(/mailto:[a-z]/i);
    }
  });

  it("derives the menus from the route registry and never names a planned route", () => {
    const code = layout();
    expect(code).toContain("buildPrimaryNavigation()");
    expect(code).toContain("buildUtilityNavigation()");
    // Every planned route is now live; the shell still names none of them by literal.
    for (const literal of [
      '"/partners',
      '"/investor-relations/',
      '"/privacy',
      '"/terms',
      '"/accessibility',
    ]) {
      for (const source of [layout(), pages(), primitives()]) {
        expect(source, literal).not.toContain(literal);
      }
    }
  });

  it("renders only the three approved figures, and no legacy count anywhere", () => {
    const home = stripComments(read(`${PUBLIC_DIR}/pages/home.tsx`));
    expect(home).toContain("homepage.publicMetrics.map");
    const c = content();
    for (const figure of ['"25+"', '"50,000+"', '"1M+"']) expect(c, figure).toContain(figure);
    // The hero names a customer count since 2026-09-12, so it has to carry
    // S-42's qualification in the sentence itself: cumulative, never a count
    // of customers held today.
    const homeContent = stripComments(read("src/lib/public-site/content/home.ts"));
    const hero = homeContent.slice(0, homeContent.indexOf("whoWeAre:"));
    if (/million customers/i.test(hero)) {
      expect(hero).toMatch(/customers served since inception/i);
      expect(hero).not.toMatch(/(active|current|existing) customers/i);
    }
    // The conflicting counts catalogued in SOURCE_REGISTER.md §4.
    for (const legacy of [
      "55,000",
      "45,000",
      "46,000",
      "40,000",
      "30,000",
      "180 distributors",
      "200 manufacturers",
      "A decade of",
    ]) {
      expect(c, legacy).not.toContain(legacy);
      for (const code of publicComponents()) expect(code, legacy).not.toContain(legacy);
    }
  });

  it("renders animated homepage proof with invariant accessible group-wide and cumulative scope", () => {
    const source = stripComments(read(`${PUBLIC_DIR}/pages/home.tsx`));
    expect(source).toContain("<CountUp");
    expect(source).toContain("value={metric.value}");
    expect((source.match(/homepage\.publicMetrics\.map/g) ?? []).length).toBe(1);
    expect(source).toMatch(
      /<dl\b[\s\S]*?homepage\.publicMetrics\.map[\s\S]*?<dt\b[^>]*>\{metric\.label\}<\/dt>[\s\S]*?<dd\b[\s\S]*?value=\{metric\.value\}[\s\S]*?\{metric\.unit\}[\s\S]*?<\/dl>/,
    );
    expect(homepage.publicMetrics).toEqual([
      { value: "25+", unit: "years", label: "Operating history across the group’s businesses." },
      { value: "50,000+", unit: "products", label: "Reported product range across the group." },
      {
        value: "1M+",
        unit: "customers served",
        label: "Cumulative customers served since inception.",
      },
    ]);
    // If the hero later mentions a figure, the approved metric scope must
    // travel with it rather than attributing the group's catalogue to one store.
    const heroCopy = `${homepage.title} ${homepage.description}`;
    if (/50,000|product range|catalogue/i.test(heroCopy))
      expect(heroCopy).toMatch(/group|businesses/i);
    if (/1M\+|million customers/i.test(heroCopy))
      expect(heroCopy).toMatch(/cumulative|since inception/i);
    expect(heroCopy).not.toMatch(/(?:active|current|existing) customers/i);
    expect(read(CSS)).toMatch(/\.lsh-proof-value\s*\{[^}]*font-variant-numeric: tabular-nums;/);
  });

  it("routes the new Home and market pointers directly to published owning fragments", () => {
    expect(ACTIONS.home_businesses.destination).toEqual({
      kind: "internal",
      path: "/#businesses",
    });
    expect(ACTIONS.market_context_section.destination).toEqual({
      kind: "internal",
      path: "/investor-relations/#market-demand",
    });
    expect(SECTION_ANCHORS[LIFE_SUPPLY_ROUTES.home]).toContain("businesses");
    expect(SECTION_ANCHORS[LIFE_SUPPLY_ROUTES.investorRelations]).toContain("market-demand");
  });

  it("builds the Home and About contracts from the content model and the brand registry", () => {
    const source = pages();
    // Enterprise slice 1 supersedes the long Home sequence, not the four
    // brands, approved history, development statuses or destinations.
    expect((source.match(/<BrandGrid\b/g) ?? []).length).toBe(1);
    const home = stripComments(read(`${PUBLIC_DIR}/pages/home.tsx`));
    const sequence = [
      "<PublicHero",
      "homepage.publicMetrics.map",
      "<BrandGrid compact",
      "homepage.audiences.items.map",
      // The section headings, not the first mention: the section index at
      // the top of the component names every eyebrow (2026-12-11).
      "homepage.direction.title",
      "about.developing.items.map",
      "homepage.closing.title",
    ];
    for (const [index, block] of sequence.entries()) {
      expect(home, block).toContain(block);
      if (index > 0)
        expect(home.indexOf(block), block).toBeGreaterThan(home.indexOf(sequence[index - 1]!));
    }
    for (const gone of [
      "homepage.whoWeAre",
      "homepage.whoWeDo",
      "homepage.operatingContext",
      "<SectionVideo",
      "<FootprintAndMilestones",
      "<OperatingBaseBand",
      "<GrowthDirection",
      "<DevelopingOpportunities",
      "<ParallaxBand",
      "contact.channels",
      "homepage.introduction",
      "clinicLifecycle",
      "homepage.metabolic",
      "homepage.paths",
    ]) {
      expect(home, gone).not.toContain(gone);
    }
    // The About sections themselves, wherever they are rendered from.
    for (const block of [
      "about.footprint",
      // Ordered by sortKey rather than by array position (round four).
      "orderedMilestones().map",
      "about.direction",
      "about.developing.lead",
      "about.developing.items.map",
    ]) {
      expect(source, block).toContain(block);
    }
    // About, rewritten on 2026-09-12 (product owner): the operating business
    // first, then what is being built, then what is only being assessed, and
    // one leadership section rather than an intro, a leader and a board.
    const about = stripComments(read(`${PUBLIC_DIR}/pages/about.tsx`));
    for (const block of [
      "{about.heroParagraphs}",
      "{about.purpose.title}",
      "{about.foundation.metrics.map(",
      "{about.operations.blocks.map(",
      "{about.priorities.items.map(",
      "{about.longerTerm.items.map(",
      "{about.approach.items.map(",
      "<LeadershipAndGovernance />",
      "{about.connect.title}",
      "<ProfileDialogs />",
    ]) {
      expect(about, block).toContain(block);
    }
    for (const gone of ["<TeamIntro />", "<Leadership />", "<BoardOfDirectors />"]) {
      expect(about, gone).not.toContain(gone);
    }
    // The hero's primary action lands on the brand grid; all business and
    // inquiry destinations still resolve through the approved registries.
    expect(home).toContain('<ActionLink action="home_businesses"');
    expect(home).toContain('id="businesses"');
    expect(home).toContain('action="contact_directory"');
    expect(home).toContain("action={item.action as ActionKey}");
    expect(content()).toContain('action: "plan_clinic"');
    expect(source).toContain('<ActionLink action="investor_information"');
  });

  it("keeps brand names as text until an authentic mark with a usage record exists, with the photograph decorative", () => {
    const code = brandGrid();
    expect(code).toContain("record.asset ?");
    expect(code).not.toMatch(/<img[\s>]/);
    expect(code).not.toContain("/lsh/");
    // The photograph sits inside the external link, so it is decorative and
    // the link keeps "Visit <brand>" plus the card text as its name.
    expect(code).toMatch(/<BrandImage[\s\S]*?decorative/);
  });

  it("shows each store's real home page only through the dated screen registry, never a raw path", () => {
    for (const code of publicComponents()) {
      expect(code).not.toContain("/lsh/sites/");
    }
    const code = siteScreen();
    expect(code).toContain("getSiteScreen(site)");
    // The laptop-style site screens went with the brand pages on 2026-09-12.
    // The consolidated page gives a visitor the shop link itself, so a
    // picture of a website adds nothing; no public page renders one now.
    for (const source of publicComponents()) {
      expect(source).not.toContain("<SiteScreen");
    }
    // Project photography goes through its own registry on the same terms.
    for (const source of publicComponents()) {
      expect(source).not.toContain("/lsh/graphics/projects/");
    }
    const clinicPage = stripComments(read(`${PUBLIC_DIR}/pages/clinic-solutions.tsx`));
    expect(clinicPage).toContain("getProjectPhotograph(");
  });

  it("renders the four brand photographs only through the registry mapping", () => {
    const code = brandImage();
    expect(code).toContain("getGraphic(BRAND_GRAPHICS[brand])");
    expect(code).toContain('alt={decorative ? "" : g.alt}');
    const graphics = stripComments(read("src/lib/public-site/graphics.ts"));
    for (const key of ["lifesupply", "wellmart", "clinics", "balkowitsch"]) {
      expect(graphics).toMatch(new RegExp(`${key}: "brand[A-Za-z]+"`));
    }
    // The brand set keeps its own provenance; the served files are the JPEG derivatives.
    expect(graphics).toContain("PNG master 1672×941 retained");
    expect(graphics).not.toMatch(/brands\/[a-z-]+\.png/);
    // Every brand photograph declares a registered crop rather than being left
    // to the source aspect. The homepage columns use the portrait crop added
    // in the 2026-09-10 design pass; the others stay square. Swept across
    // every public component that renders one, so a new placement cannot skip
    // the crop by not being on a hand-written list.
    const placements = publicComponentFiles().filter((file) => read(file).includes("<BrandImage"));
    expect(placements.length).toBeGreaterThan(0);
    for (const file of placements) {
      // Compact Home selects a registered landscape crop; legacy placements
      // retain their registered portrait/square treatments.
      expect(read(file), file).toMatch(
        /presentation=(?:"(?:square|portrait|landscape)"|\{compact \? "landscape" : "portrait"\})/,
      );
    }
    expect(brandGrid()).toContain('getGraphic("balkowitschProducts")');
    expect(brandGrid()).toContain('compact && record.key === "balkowitsch"');
    expect(brandImage()).toContain('presentation === "portrait"');
  });

  it("keeps the grouped navigation keyboard-operable and the panel hover-free", () => {
    const code = layout();
    // CSS focus/hover must not reopen a panel after its state says closed.
    const menu = bodyOf(code, "NavGroupMenu");
    expect(menu).not.toMatch(/group-(hover|focus-within):(visible|opacity-100|rotate-180)/);
    expect(code).toContain("aria-expanded={open}");
    expect(code).toMatch(/aria-controls=\{`lsh-menu-\$\{group\.key\}`\}/);
    expect(menu).toContain('event.key !== "Escape" || !open');
    expect(menu).toMatch(/const closePanel = \(\) => \{[^}]*setOpen\(false\)/);
    expect(menu).toMatch(
      /event\.key !== "Escape"[\s\S]*?closePanel\(\);[\s\S]*?triggerRef\.current\?\.focus\(\)/,
    );
    expect(menu).toMatch(/open \? "visible opacity-100" : "invisible opacity-0/);
    expect(menu).toContain("hidden={!open}");
    expect(menu).toContain("inert={!open}");
    // Every dropdown and expanded mobile group opens with the group's own
    // page, named by the page's own label since 2026-09-13 ("Investor Info").
    expect((code.match(/label=\{group\.hubLabel \?\? "Overview"\}/g) ?? []).length).toBe(2);
    expect(code).toContain("neverCurrent");
    // The mobile panel lists group children as plain rows; nothing depends on hover there.
    expect(code).toMatch(/id="lsh-mobile-menu"[\s\S]*?PRIMARY_NAV\.map[\s\S]*?group\.links\.map/);
    // Groups collapse behind a real button with state and a controlled list,
    // one open at a time, the current page's group first; never hover.
    expect(code).toContain("aria-expanded={expandedGroup === group.key}");
    expect(code).toContain("aria-controls={`lsh-mobile-group-${group.key}`}");
    // Keep the display-class switch as well as semantic hidden/inert: a grid
    // utility can outrank preflight [hidden], but the closed class cannot.
    expect(code).toMatch(/expandedGroup === group\.key\s*\?\s*"grid[^"]*"\s*:\s*"hidden"/);
    expect(code).toContain("hidden={expandedGroup !== group.key}");
    expect(code).toContain("inert={expandedGroup !== group.key}");
    expect(code).toContain("setExpandedGroup(activeGroup?.key ?? null)");
  });
});

describe("restructure of 2026-09-08: sections, redirects, leadership, and Pharmacy Solutions", () => {
  const nextConfig = () => stripComments(read("next.config.ts"));

  it("redirects every withdrawn address permanently and keeps it on the public-host allowlist", () => {
    const config = nextConfig();
    for (const source of [
      "/our-operations",
      "/our-operations/lifesupply",
      "/our-operations/wellmart-medical",
      "/our-operations/balkowitsch",
      "/our-operations/lifesupply-clinics",
      "/our-operations/technology-fulfilment",
      "/clinic-solutions/design-build",
      "/investor-relations/documents",
      "/investor-relations/shareholder-services",
    ]) {
      expect(config, source).toContain(`source: "${source}"`);
    }
    // 2026-09-09: the documents index merged into News & resources; since
    // 2026-09-13 it is the investor page's materials section, in one hop.
    expect(config).toContain('destination: "/investor-relations#materials"');
    expect(config).not.toContain('destination: "/news"');
    for (const code of publicComponents()) {
      expect(code).not.toMatch(/shareholder/i);
      expect(code).not.toContain("RelatedActions");
    }
    for (const slug of [
      "ben-hastibakhsh",
      "gary-li",
      "craig-loverock",
      "mike-gill",
      "christopher-ishola",
      "ross-jelveh-2",
      "dr-margaret-clarke-2",
      "john-anderson-2",
    ]) {
      expect(config, slug).toContain(`"${slug}"`);
    }
    expect(config).toContain('destination: "/about-us"');
    expect(config).not.toContain('destination: "/ross-jelveh-2"');
    // The directors restored on 2026-09-09 are live profiles, not redirects.
    for (const slug of ["keith-dolo-2", "barrett-e-g-sleeman", "david-vogt", "abdul-ladha"]) {
      expect(config, slug).not.toContain(`"${slug}"`);
    }
  });

  it("names the sections as the product owner set them and leaves no trace of the old ones", () => {
    const routes = stripComments(read(ROUTES_FILE));
    expect(routes).toContain('label: "Medical Supplies"');
    expect(routes).toContain('label: "Pharmacy Solutions"');
    expect(routes).not.toContain('label: "Our Businesses"');
    for (const source of [layout(), pages(), primitives()]) {
      expect(source).not.toContain("Our Businesses");
      expect(source).not.toContain("Design & build");
      expect(source).not.toMatch(/ClinicsBrandPage|DesignBuildPage|OperationsPage\b/);
    }
  });

  it("presents Pharmacy Solutions as a proposition in development, with one enquiry and no pharmacy operation, transaction, or dispensing claim", () => {
    const pharmacy = stripComments(read("src/lib/public-site/content/pharmacy.ts"));
    // The unpublished direction block keeps its status on record.
    expect(pharmacy).toContain('status: "Under evaluation"');
    // Boundaries blocks were internal guidance and left every page on 2026-09-09 (product owner);
    // the claims they guarded against stay banned below.
    expect(pharmacy).not.toContain("boundaries:");
    expect(stripComments(read("src/lib/public-site/content/partners.ts"))).not.toContain(
      "boundaries:",
    );
    for (const file of ["pharmacy", "partners"]) {
      expect(stripComments(read(`${PUBLIC_DIR}/pages/${file}.tsx`)), file).not.toMatch(
        /Boundaries/,
      );
    }
    expect(pharmacy).not.toMatch(/\bour pharmac(y|ies)\b/i);
    // The ban targets the claim of having or running a licensed pharmacy
    // rather than the words themselves, so the page can still point to the
    // investor page's evaluation of that question.
    expect(pharmacy).not.toMatch(/\b(our|its|the company's) licen[cs]ed pharmacy\b/i);
    expect(pharmacy).not.toMatch(
      /(operates?|owns?|runs?|holds?) an? licen[cs]ed pharmac(y|ies)\b/i,
    );
    expect(pharmacy).not.toMatch(/dispens(es|ing) (medication|prescriptions)/i);
    // The two pharmacy businesses stay apart: the unpublished scope note keeps
    // the distinction on record, and the page says it in one sentence that
    // points to Investor Information (product owner, 2026-09-13).
    expect(pharmacy).toContain("This page is about supplying pharmacies");
    expect(pharmacy).toContain("Supplying pharmacies and running one are different businesses");
    expect(pharmacy).toContain("none of them is offered, licensed or operating");
    expect(pharmacy).toContain("addressed separately in Investor Information");
    expect(pharmacy).not.toMatch(
      /(acquire|acquisition of|closing|signed|announce[sd]?) (a |the )?pharmacy/i,
    );
    const page = stripComments(read(`${PUBLIC_DIR}/pages/pharmacy.tsx`));
    // The hero carries the status; the page has no under-evaluation section
    // of its own and no hub diagram; the distinction sentence renders.
    expect(page).toContain("status={hub.status}");
    expect(page).not.toContain("hub.direction");
    expect(page).not.toContain("hub.value");
    expect(page).not.toContain("CarePathwayDiagram");
    expect(page).toContain("{specialty.investorNote}");
    expect(pharmacy).toContain("Pharmacy supply programs are not yet available.");
    expect(pharmacy).toContain("Medication and dispensing are outside the proposed scope.");
    // One enquiry destination: nothing on the page carries the metabolic subject.
    expect(page).not.toContain("discuss_program");
    expect(pharmacy).not.toContain("discuss_program");
    // Consumables are replenished; nothing reads as a prescription refill.
    expect(pharmacy).not.toMatch(/\brefills?\b/i);
    expect(pharmacy).not.toMatch(/\b(has|have) (helped|reduced|improved|delivered)\b/i);
    expect(pharmacy).not.toMatch(/subscription is available\b/i);
    // The proposed tools are proposed, and the concept above them says so.
    expect(pharmacy).toContain("not currently offered as a pharmacy portal");
    expect(page).toContain('demo="pharmacy"');
    expect(page).toContain("label={tools.concept.label}");
    expect(page.indexOf("{tools.status}")).toBeLessThan(page.indexOf("<PortalConcept"));
    // Three levels of engagement (second brief, 2026-09-13), in order: what
    // is available today through the stores, what is in development, and
    // what is under evaluation; each conversation with its own subject.
    for (const anchor of ["products", "relationships", "partner-program", "tools", "specialty"]) {
      expect(page, anchor).toContain(`id="${anchor}"`);
    }
    expect(page.indexOf('id="products"')).toBeLessThan(page.indexOf('id="partner-program"'));
    expect(page.indexOf('id="partner-program"')).toBeLessThan(page.indexOf('id="specialty"'));
    expect(pharmacy).toContain("Products are available through the operating stores.");
    expect(pharmacy).toContain(
      "Availability, resale arrangements, pricing, and supply terms would be confirmed with the relevant operating business.",
    );
    expect(pharmacy).not.toMatch(/wholesale (program|pricing) (is|are) (available|offered)/i);
    // Compounding as it stands in law: a lawful pathway and satisfied
    // conditions, never a blanket authorization awaited, never one country's
    // permission presented as the other's, and nothing offered today.
    expect(pharmacy).toContain(
      "where a lawful pathway exists and the required professional, operational, and regulatory conditions can be satisfied",
    );
    expect(pharmacy).toContain(
      "A permission in one country is not a permission to supply another.",
    );
    expect(pharmacy).toContain(
      "LifeSupply does not currently offer compounded medications or peptide-compounding services.",
    );
    expect(pharmacy).not.toMatch(/when (Health Canada|the FDA) (allows|permits|approves)/i);
    expect(pharmacy).not.toMatch(/order peptides|join the waitlist/i);
    // Compounding a preparation and synthesizing its ingredient stay distinct.
    expect(pharmacy).toContain("separate activities from compounding");
    for (const subject of [
      '"Pharmacy purchasing"',
      '"Pharmacy supply program"',
      '"Strategic pharmacy opportunity"',
    ]) {
      expect(stripComments(read("src/lib/public-site/actions.ts")), subject).toContain(subject);
    }
  });

  it("retains the record, strategy and ambition copy without restoring the retired homepage panels", () => {
    const home = stripComments(read("src/lib/public-site/content/home.ts"));
    // Archived panels remain exactly three: record, strategy, then ambition.
    // The eyebrows were rewritten in the product owner's copy pass on
    // 2026-09-11; the framing and its order are the rule, not the wording.
    const whoWeAre = home.slice(home.indexOf("whoWeAre: {"));
    const nextKey = whoWeAre.slice(1).search(/\n {2}[a-zA-Z]+: \{/);
    const panels = nextKey === -1 ? whoWeAre : whoWeAre.slice(0, nextKey + 1);
    const eyebrows = [...panels.matchAll(/eyebrow: "([^"]+)"/g)].map((match) => match[1]);
    expect(eyebrows).toEqual([
      "Experience and direction",
      "Our record",
      "Our strategy",
      "Our ambition",
    ]);
    // The substance of each panel is unchanged, and stays with its frame.
    for (const [index, line] of [
      "more than 25 years of operating history",
      "Our strategy combines",
      "Our ambition is to build lasting supply relationships",
    ].entries()) {
      expect(panels, line).toContain(line);
      expect(panels.indexOf(line), line).toBeGreaterThan(
        panels.indexOf(`eyebrow: "${eyebrows[index + 1]}"`),
      );
    }
    // Trimmed on the product owner's instruction, later on 2026-09-09.
    expect(home).not.toContain("as cited in the 2025 annual-report narrative, and a founding");
    expect(home).not.toContain("standfirst");
    // The utility strip carries no hover rule; the primary menu keeps it.
    expect(layout()).toContain('variant="utility"');
    expect(layout()).toContain("border-t-2 border-white/15 border-t-[var(--lsh-brand-red)]");
    for (const banned of [
      /a decade/i,
      /we are growing/i,
      /we are acquiring/i,
      /has acquired|have acquired/i,
      /one of the largest/i,
      /\bannually\b/i,
    ]) {
      expect(home, String(banned)).not.toMatch(banned);
    }
    // Enterprise slice 1 opens with static scoped proof, not the archived
    // panels or red restatement of the business.
    const page = stripComments(read(`${PUBLIC_DIR}/pages/home.tsx`));
    expect(page).not.toContain("homepage.whoWeAre");
    expect(page).not.toContain("homepage.operatingContext");
    expect(page.indexOf("homepage.publicMetrics.map")).toBeGreaterThan(page.indexOf("<PublicHero"));
    expect(page.indexOf("homepage.publicMetrics.map")).toBeLessThan(page.indexOf("<BrandGrid"));
  });

  it("closes About on the developing opportunities, carries no group or capabilities section, and divides it with decorative legacy bands", () => {
    const page = stripComments(read(`${PUBLIC_DIR}/pages/about.tsx`));
    const aboutContent = stripComments(read("src/lib/public-site/content/about.ts"));
    for (const gone of [
      "Connected channels",
      "Published entities",
      "Shared capabilities",
      "corporate",
    ]) {
      expect(page, gone).not.toContain(gone);
      expect(aboutContent, gone).not.toContain(gone);
    }
    // Retitled "Solutions development" on 2026-09-12 (product owner).
    expect(aboutContent).toContain('eyebrow: "Solutions development"');
    expect(aboutContent).toContain("New supply programs for clinics and pharmacies.");
    // The growth paragraph (after the prior site's "Our growth strategy") is
    // strategy and objective, never a transaction under way or an available
    // service. It renders on the homepage since 2026-09-11, through the
    // sections file About and the homepage share.
    const shared = stripComments(read(`${PUBLIC_DIR}/pages/about-sections.tsx`));
    expect(shared).toContain("{about.developing.lead}");
    const home = stripComments(read(`${PUBLIC_DIR}/pages/home.tsx`));
    // Home now renders a compact list from the same approved development
    // records; each status, detail and registry destination must survive.
    for (const field of [
      "about.developing.items.map",
      "{about.developing.note}",
      "{item.status}",
      "{item.detail}",
      "href={DEVELOPING_ROUTES[item.key]}",
      "aria-label={item.title}",
    ]) {
      expect(home, field).toContain(field);
    }
    // The approved growth-strategy paragraph left this section when it was
    // rewritten on 2026-09-12. It is kept on the record as `growthStrategy`
    // and renders nowhere, so this asserts that rather than its presence in
    // the module, which would now say nothing about any page.
    expect(aboutContent).toContain("growthStrategy:");
    expect(shared).not.toContain("about.developing.growthStrategy");
    // The section no longer says "under evaluation" in its title, so the
    // note is what states plainly that neither programme can be bought, and
    // it has to be rendered rather than merely present.
    expect(aboutContent).toContain("These programs are currently in development.");
    expect(shared).toContain("{about.developing.note}");
    // Each card carries its own status, detail and destination label.
    expect(shared).toContain("{item.status}");
    expect(shared).toContain("{item.detail}");
    expect(shared).toContain("{item.cta}");
    // Each card is a link to its own page under Solutions (product owner,
    // 2026-09-12). The destination is read from the route registry by the
    // item's key, so the content model holds no paths and a card cannot point
    // at an address the registry does not publish.
    expect(shared).toContain("href={DEVELOPING_ROUTES[item.key]}");
    // `article` is not a name-from-content role, so the link needs its own
    // label or it reaches assistive technology unnamed.
    expect(shared).toContain("aria-label={item.title}");
    expect(shared).toContain("metabolic: METABOLIC_ROUTES.hub");
    expect(shared).toContain("pharmacy: PHARMACY_ROUTES.hub");
    expect(aboutContent).not.toMatch(/developing[\s\S]{0,1200}"\/metabolic-health/);
    // The note and the card details were unpublished on 2026-09-12 and
    // published again the same day when the section was rewritten as
    // Solutions development; both are asserted as rendered above.
    const blockOf = (key: string) => {
      const from = aboutContent.indexOf(`${key}: {`);
      const rest = aboutContent.slice(from);
      const next = rest.slice(1).search(/\n {2}[a-zA-Z]+: \{/);
      return next === -1 ? rest : rest.slice(0, next + 1);
    };
    // Two programmes on the homepage and the same two on About, each marked
    // in development in its own block.
    expect((blockOf("developing").match(/status: "In development"/g) ?? []).length).toBe(2);
    expect((blockOf("priorities").match(/status: "In development"/g) ?? []).length).toBe(2);
    for (const banned of [
      /\bwe (will|are going to) (launch|open|acquire)\b/i,
      /\bcoming soon\b/i,
    ]) {
      expect(aboutContent, String(banned)).not.toMatch(banned);
    }
    // About closes on the contact section and the profile dialogs, and
    // nothing follows them but the footer (product owner, 2026-09-12).
    expect(page.trimEnd()).toMatch(/<ProfileDialogs \/>\s*<\/LifeSupplyLayout>\s*\);\s*}\s*$/);
    expect(page.indexOf("<LeadershipAndGovernance />")).toBeLessThan(
      page.indexOf("{about.connect.title}"),
    );
    // The hero backdrop and the one remaining band, each decorative, drawn
    // from the registry, never a path literal. The warehouse band moved to
    // the homepage with the operating-base section.
    expect(page).toContain('media={<GraphicBackdrop graphic="aboutMedtech" position="62% 50%" />}');
    // Home retains its original registered hero photograph, not a separate
    // editorial still life, now as the pinned scene behind the page
    // (2026-12-11); the removed warehouse/history section stays gone.
    expect(home).toContain("<HomeParallax");
    expect(home).toContain('ground="scene"');
    expect(home).not.toContain('treatment="editorial"');
    expect(home).not.toContain("<OperatingBaseBand");
    // The owner restored bounded desktop photo depth; the image remains
    // decorative and scoped proof/source remain readable without JavaScript.
    expect(page).not.toContain("<ParallaxBand");
    expect(page).toContain('getLegacyBand("desk")');
    expect(page).toContain('data-band="desk"');
    expect(page).toMatch(/<PhotoDepth>[\s\S]*?src=\{foundationImage\.src\}[\s\S]*?alt=""/);
    expect(read(`${PUBLIC_DIR}/photo-depth.tsx`)).toContain('aria-hidden="true"');
    expect(page).toContain("about.foundation.metrics.map");
    expect(page).toContain("{about.foundation.source}");
    expect(shared).toContain('getLegacyBand("warehouse")');
    expect(shared).toContain('data-band="warehouse"');
    expect(shared).toMatch(/<div aria-hidden="true"[\s\S]*?src=\{image\.src\}[\s\S]*?alt=""/);
    // The band lines repeat approved copy only: the three cited figures and
    // the brand count.
    expect(aboutContent).toContain(
      "More than 25 years of operations, more than 50,000 products, more than 1 million customers served.",
    );
    expect(aboutContent).toContain(
      "Four operating websites in Canada and the United States, behind one group.",
    );
  });

  it("lists the confirmed leader and the four directors of the prior site, and none of the withdrawn people", () => {
    const teamPage = stripComments(read(`${PUBLIC_DIR}/pages/team-sections.tsx`));
    // One section since 2026-09-12 (product owner): Abdul Ladha was both the
    // Leadership card and the first director, and now appears once.
    expect(teamPage).toContain("team.hero.eyebrow");
    expect(teamPage).toContain("board.map(");
    expect(teamPage).not.toContain("labels.management");
    expect(teamPage).not.toMatch(/export function (TeamIntro|Leadership)\b/);
    const teamContent = stripComments(read("src/lib/public-site/content/team.ts"));
    // Four profiles, four board cards, one leadership card.
    expect((teamContent.match(/slug: "/g) ?? []).length).toBe(9);
    for (const slug of ["abdul-ladha", "keith-dolo-2", "barrett-e-g-sleeman", "david-vogt"]) {
      expect(teamContent).toContain(`"${slug}"`);
    }
    for (const name of [
      "Hastibakhsh",
      "Gary Li",
      "Loverock",
      "Mike Gill",
      "Ishola",
      "Jelveh",
      "Holowenko",
      "Anderson",
    ]) {
      for (const source of [teamContent, ...publicComponents()]) {
        expect(source, name).not.toContain(name);
      }
    }
    // The 2022 board appointment came off the timeline on 2026-09-13 (product
    // owner: not material). Her profile was withdrawn on 2026-09-08, so she is
    // now named nowhere on the site, which is what this asserts.
    expect(stripComments(read("src/lib/public-site/content/about.ts"))).not.toContain(
      "Margaret Clarke",
    );
  });
});

describe("Stage 3 brands, Clinic Solutions, and Shop & Services", () => {
  const clinicPages = () => stripComments(read(`${PUBLIC_DIR}/pages/clinic-solutions.tsx`));
  /**
   * The body of one function in a source file, up to the next top-level
   * function. Clinic Solutions became one page with four sections on
   * 2026-09-10, so a rule that used to be "this page does not contain X" is
   * now "this section does not contain X" — the same rule, read at the
   * granularity the page now has.
   */
  const sectionBody = (source: string, name: string): string => {
    const body = bodyOf(source, name);
    expect(body, name).not.toBe("");
    return body;
  };
  // Shop & Services merged into the Medical Supplies stores section on
  // 2026-09-10, so the rules that were about that page now read this one.
  const storesPage = () => stripComments(read(`${PUBLIC_DIR}/pages/operations.tsx`));
  const contactPage = () => stripComments(read(`${PUBLIC_DIR}/pages/contact.tsx`));
  const clinicsContent = () => stripComments(read("src/lib/public-site/content/clinics.ts"));

  it("keeps clinic development distinct from patient care on every clinic page", () => {
    // The distinction sentence is content; every Clinic Solutions page and
    // the Clinics brand page render it. Nothing anywhere describes owned
    // clinics or patient care as a company service.
    expect(clinicsContent()).toContain("does not operate patient-care clinics");
    // Two statements of the boundary, each in the section it bounds (page
    // redesign, 2026-09-10). It used to sit in a grey box at position two,
    // ahead of everything it qualified; the planning section now carries it
    // where a reader has just learned what the service is, and the
    // ongoing-supplies section states it in its own words because that reader
    // is buying rather than building (round four, change 5).
    expect(sectionBody(clinicPages(), "PlanningSection")).toContain("{hub.planning.boundary}");
    expect(sectionBody(clinicPages(), "OngoingSuppliesSection")).toContain("{page.boundary}");
    expect(clinicsContent()).toContain("It does not operate patient-care clinics");
    expect(clinicsContent()).toContain(
      "LifeSupply does not operate patient-care clinics and takes no part in clinical decisions",
    );
    expect(clinicPages()).toContain("{page.boundary}");
    for (const source of [content(), ...publicComponents()]) {
      expect(source).not.toMatch(/\bour (patient-care )?clinics\b/i);
      expect(source).not.toMatch(/\bpatient care (is|we) (provided|provide)/i);
    }
  });

  it("attributes delivery roles only as the Clinics site states them", () => {
    // The work is attributed to LifeSupply Clinics and its core partners, and
    // no further. It is said once, in the planning section, where the reader
    // has just learned what the service is; the projects section used to
    // restate it (product owner, 2026-09-11).
    expect(clinicsContent()).toContain("delivers the construction with its core partners");
    expect((clinicsContent().match(/core partners/g) ?? []).length).toBe(1);
    expect(clinicsContent()).not.toContain("this site attributes no construction work");
    expect(sectionBody(clinicPages(), "ProjectsSection")).not.toContain("{attribution}");
    // And the projects are claimed as projects, not as six completed builds:
    // what is published is six project pages, one of which does not describe
    // construction at all.
    expect(clinicsContent()).toContain("Six clinic projects across British Columbia");
    expect(clinicsContent()).not.toMatch(/clinics built/i);
  });

  it("treats post-opening supply as conditional on every clinic page", () => {
    expect(clinicsContent()).toMatch(
      /Projects, equipment purchases, and ongoing supplies are scoped and agreed separately/,
    );
    // One closing band, carrying the sequence qualification.
    //
    // The ongoing-supplies section used to carry a "Discussed case by case"
    // note listing four services the site does not offer. What matters is not
    // that the absence is announced but that nothing beyond the published
    // scope is ever claimed, so that is what this asserts (product owner,
    // 2026-09-11).
    expect((clinicPages().match(/<ClosingBand \/>/g) ?? []).length).toBe(1);
    expect(clinicPages()).toContain("{close.qualification}");
    const hrefs = clinicsContent().match(
      /https:\/\/(?:lifesupply\.ca|wellmartmedical\.com)\/[a-z-]+\//g,
    );
    expect(hrefs, "the supply section names published store categories").not.toBeNull();
    expect((hrefs ?? []).length).toBeGreaterThanOrEqual(4);
    for (const unclaimed of [
      /par-level/i,
      /automatic replenishment/i,
      /contracted procurement/i,
      /approved substitution/i,
    ]) {
      expect(clinicsContent(), String(unclaimed)).not.toMatch(unclaimed);
    }
    // And the supplies page points at the project service rather than
    // explaining it, so a buying clinic is not made to read project terms.
    expect(clinicsContent()).toContain("are a separate service, for British Columbia projects");
  });

  it("never restates store terms: thresholds, delivery times, or prices", () => {
    for (const source of [content(), ...publicComponents()]) {
      expect(source).not.toMatch(/\$\s?\d{2,3}(\.\d{2})?\b(?![KM])/);
      expect(source).not.toMatch(/business days/i);
      expect(source).not.toMatch(/free shipping (on|over|in) /i);
    }
    expect(storesPage()).not.toMatch(/add to cart|checkout|\bprice\b/i);
  });

  it("reads categories, support channels, and project links from the registries and content", () => {
    // The three brand pages became the three store profiles on 2026-09-12,
    // and on 2026-09-13 the category explorer took over the category links:
    // every one is resolved from the registry by label, so the page can only
    // render a category page the registry observed on the store, and the
    // content model never carries a store URL of its own.
    expect(storesPage()).toContain("getBrandCategory(entry.brand, label)");
    expect(storesPage()).toContain("category.url");
    expect(stripComments(read("src/lib/public-site/content/businesses.ts"))).not.toMatch(
      /https?:\/\//,
    );
    expect(clinicPages()).toContain("projects.items");
    expect(contactPage()).toContain("contact.intents.map");
    expect(contactPage()).toContain("contact.existingOrder");
    // The stores section renders the registry, not a hand-written list. The
    // "Geography and currency" and "Support boundary" blocks came off on
    // 2026-09-12 (product owner), so what they carried has to be carried by
    // the cards and the section's own intro: every card still names its
    // country, its currency and its own support address, and the intro still
    // says this site sells nothing and takes no orders.
    expect(storesPage()).toContain("stores.map");
    expect(storesPage()).toContain("brandGeography(record)");
    // The store's own support page, rather than its address repeated on
    // this one: the store publishes current hours and channels, and a page
    // that copies them goes stale (product owner, 2026-09-12).
    expect(storesPage()).toContain("record.supportUrl");
    expect(storesPage()).not.toContain("record.supportPhone");
    expect(storesPage()).not.toContain("{hub.stores.support.text}");
    expect(storesPage()).not.toContain("{hub.stores.geography.text}");
    expect(storesPage()).toContain("{hub.stores.intro}");
  });

  it("gives every Stage 3 page one PublicHero and the shared layout", () => {
    for (const source of [clinicPages(), storesPage(), contactPage()]) {
      const exported = (source.match(/^export function \w+Page\b/gm) ?? []).length;
      expect(exported).toBeGreaterThan(0);
      expect((source.match(/<PublicHero\b/g) ?? []).length).toBe(exported);
      expect((source.match(/<LifeSupplyLayout>/g) ?? []).length).toBe(exported);
    }
  });
});

describe("Stage 4 Metabolic Health and the eight pathways", () => {
  const metabolicPage = () => stripComments(read(`${PUBLIC_DIR}/pages/metabolic.tsx`));
  const metabolicContent = () => stripComments(read("src/lib/public-site/content/metabolic.ts"));

  it("states the availability and the clinical boundary once, above everything they qualify", () => {
    const page = metabolicPage();
    // Metabolic Health is one page since 2026-09-10, so the band renders once
    // — but it must render before any pathway, or a reader reaches a pathway
    // without the status that qualifies it.
    // The availability statement is in the hero, and the two boundaries that
    // qualify the page are in one band beneath it. A status band, a separate
    // disclaimer and an "Important information" list of four carried these
    // between them before 2026-09-11, saying "not available" five times.
    expect((page.match(/<BoundariesBand \/>/g) ?? []).length).toBe(1);
    // The status is the hero's own line, separate from the proposition it
    // qualifies (2026-09-11), and the two boundaries close the page as
    // essential information rather than opening it as a caveat.
    expect(page).toContain("{hub.status}");
    const body = page.slice(page.indexOf("export function MetabolicHealthPage("));
    expect(body.indexOf("<BoundariesBand />")).toBeGreaterThan(body.indexOf("<ClosingBand />"));
    expect(metabolicContent()).toContain(
      "In development. Program configurations and contracted services are not yet available.",
    );
    // The eight share one status, stated once for the section rather than
    // in a column that said the same thing eight times (2026-09-11).
    expect(metabolicContent()).toContain("All eight are in development.");
    expect(
      (metabolicContent().match(/not yet available\./g) ?? []).length,
      "the availability statement is made once, in the hero",
    ).toBe(1);
    expect(metabolicContent()).toContain("does not diagnose, prescribe, or recommend");
  });

  it("makes no SKU, price, discount, insurance, storage, or clinical claim", () => {
    const c = metabolicContent();
    for (const banned of [
      /\bSKU\b/i,
      /\$\s?\d/,
      /\bdiscount\b/i,
      /\d+\s?% off/i,
      /\binsurance\b|\bcovered by\b/i,
      /keeps? (it |supplies )?(cold|cool)/i,
      /\bclinically (proven|shown)\b/i,
      // "prescribed device" is compatibility language; the site itself never diagnoses or prescribes.
      /(?<!does not )diagnos/i,
      /(?<!does not diagnose, )prescribes?/i,
    ]) {
      expect(c, String(banned)).not.toMatch(banned);
    }
    expect(metabolicPage()).not.toMatch(/add to cart|buy now|\bcheckout\b/i);
  });

  it("excludes medication from every pathway and never claims a universal device", () => {
    const c = metabolicContent();
    expect((c.match(/MEDICATION_EXCLUDED/g) ?? []).length).toBeGreaterThanOrEqual(9);
    expect(c).toContain("An insulin syringe is not universal injectable equipment");
    expect(c).not.toMatch(/(fits|works with|suits) (all|any|every) (pen|device|syringe|meter)/i);
    expect(c).not.toMatch(/\buniversal (pack|pen|syringe|needle|kit)\b/i);
  });

  it("keeps starter items out of refills and claims no refill service that does not exist", () => {
    const c = metabolicContent();
    expect(c).toContain("Starter items are not refills.");
    expect(c).toContain("no automatic shipment, no reminder service, and no subscription");
    // Today's position, not a permanent prohibition (round two, 2026-09-10).
    expect(c).toContain("on this site today");
    // No recurring-arrangement process is described, because none exists (round two review).
    expect(c).not.toMatch(/would be proposed separately|recurring arrangement/i);
    expect(c).not.toMatch(/subscribe and save|auto-?ship (is|now) available/i);
  });

  it("resolves browse links only through the brand registry and says so when there is none", () => {
    const page = metabolicPage();
    expect(page).toContain("getBrandCategory(ref.brand, ref.category)");
    expect(page).toContain("{kit.browseNote}");
    expect(metabolicContent()).toContain(
      "No operating store publishes a sharps-container category today",
    );
  });
});

describe("Stage 5 partners, investors, team, news, and policies", () => {
  const stage5Content = () =>
    ["investors", "partners", "team", "news", "policies"]
      .map((name) => stripComments(read(`src/lib/public-site/content/${name}.ts`)))
      .join("\n");
  const stage5Pages = () =>
    ["investors", "partners", "team-sections", "news", "policies"]
      .map((name) => stripComments(read(`${PUBLIC_DIR}/pages/${name}.tsx`)))
      .join("\n");

  it("names no financing amount, valuation, exchange, listing, structure, or counterparty (S-63, S-65)", () => {
    const c = stage5Content();
    for (const banned of [
      /\$\s?4\.2/,
      /\bmillion\b/i,
      /\bvaluation\b/i,
      /\bIRR\b/,
      /\bshare (count|price)\b/i,
      /\bTSXV?\b/,
      /\bCSE\b/,
      /\bCPC\b/,
      /\bCDNX\b/,
      /\bFendX\b/i,
      /(shares?|company|stock|securities) (is|are|be|become|becoming|will be) listed/i,
      /listed on (the |a |an )?(exchange|TSX|CSE|NASDAQ|NYSE)/i,
      /public listing|go(ing)? public|IPO/i,
      /letter of intent (has|was|is) (been )?signed/i,
      /\bsigned (a |an )?(agreement|partnership|LOI)\b/i,
    ]) {
      expect(c, String(banned)).not.toMatch(banned);
    }
    // Only the three approved figures appear anywhere in the Stage 5 copy,
    // apart from the one figure inside a director's biography, which
    // describes a bank loan portfolio he supervised, never LifeSupply. The
    // second such figure -- a former employer's market capitalisation in
    // Keith Dolo's biography -- left with the 2026-09-12 rewrite.
    const dollars = c.match(/\$[\d.,]+( billion|[MK])?/g) ?? [];
    expect(new Set(dollars)).toEqual(new Set(["$5 billion"]));
    const teamContent = stripComments(read("src/lib/public-site/content/team.ts"));
    expect(teamContent.match(/\$[\d.,]+( billion|[MK])?/g)).toEqual(["$5 billion"]);
  });

  it("keeps static documents at a request step and downloads only through the published read model", () => {
    expect(stage5Content()).not.toMatch(/\.pdf/i);
    // The documents index lived on News & resources from 2026-09-09; it is the
    // investor page's materials section since 2026-09-13.
    const newsPage = stripComments(read(`${PUBLIC_DIR}/pages/news.tsx`));
    const investors = stripComments(read(`${PUBLIC_DIR}/pages/investors.tsx`));
    // The only download link is built from a published record's same-origin path; never a literal file.
    expect(investors).toContain("publishedDocumentUrl(doc.downloadPath)");
    expect(newsPage).not.toContain("publishedDocumentUrl");
    for (const code of [newsPage, investors]) {
      expect(code).not.toMatch(/\bdownload=/);
    }
    expect(investors).not.toMatch(/href="https?:\/\//);
    expect(existsSync(join(ROOT, "public/documents"))).toBe(false);
    expect(existsSync(join(ROOT, "public/investors"))).toBe(false);
  });

  it("resolves team titles only through the dated legacy profiles, and no longer renders the undated deck", () => {
    const teamPage = stripComments(read(`${PUBLIC_DIR}/pages/team-sections.tsx`));
    // Titles still resolve through the dated legacy profiles, now on the one
    // combined section's cards rather than on a separate leadership card.
    expect(teamPage).toContain("legacyTitle(director.slug)");
    expect(teamPage).not.toMatch(/member\.role|director\.role/);
    expect(stage5Pages()).not.toContain("investor-presentation-preview");
    expect(stage5Content()).not.toContain("investor-presentation-preview");
  });

  it("authors no company news or resource statically, and fabricates no author or date", () => {
    const c = stripComments(read("src/lib/public-site/content/news.ts"));
    // Since Stage 6 these families are governed; the static module holds only the historical record.
    expect(c).not.toMatch(/^\s{2}current:/m);
    expect(c).not.toMatch(/^\s{2}resources:/m);
    expect(c).not.toMatch(/author: "/);
    expect(c).not.toMatch(/reviewer: "/);
    const page = stripComments(read(`${PUBLIC_DIR}/pages/news.tsx`));
    // Items come only from the published read model; the page authors none.
    expect(page).toContain("current.data.map");
    expect(page).toContain("resources.data.map");
    // A section that fetched cleanly and returned nothing is left out rather than
    // announcing itself as empty (2026-09-09); an outage still says so.
    expect((page.match(/isEmpty\(/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(page).toContain("sections.current.unavailable");
    expect(page).toContain("sections.resources.unavailable");
  });

  it("states the policies as current behaviour: no form, no cookie, no tracker, and no consent claim", () => {
    const c = stripComments(read("src/lib/public-site/content/policies.ts"));
    expect(c).toContain("do not set cookies");
    expect(c).toContain("no third-party analytics");
    // The one embedded video is stated as click-to-load, on the privacy-enhanced host.
    expect(c).toContain("until you press play");
    expect(c).toContain("privacy-enhanced");
    expect(c).toContain("no form, no account, no newsletter sign-up, and no inquiry intake");
    expect(c).not.toMatch(/cookie (banner|consent)/i);
    expect(c).not.toMatch(/we (collect|store) your/i);
    expect(c).not.toMatch(/Google Analytics|GA4/);
    // The public shell still loads no third-party script and sets no cookie.
    expect(layout()).not.toMatch(/<script/i);
    expect(layout()).not.toMatch(/document\.cookie/);
  });

  it("routes the three clinic audiences once, with supply needing no project", () => {
    // The page asked the same routing question three times before saying
    // anything: a section-navigation strip, a two-card "which do you need",
    // and a three-card "plan / equip / supply", all pointing at the same
    // places. One router replaced them on 2026-09-10, and this asserts there
    // is exactly one.
    const c = stripComments(read("src/lib/public-site/content/clinics.ts"));
    const page = stripComments(read(`${PUBLIC_DIR}/pages/clinic-solutions.tsx`));

    // Three routes, each naming the section it goes to.
    for (const href of ["#planning", "#equipment", "#ongoing-supplies"]) {
      expect(c, href).toContain(`href: "${href}"`);
    }
    expect(c).toContain('href: "#collaboration"');
    expect((page.match(/router\.routes\.map/g) ?? []).length).toBe(1);

    // A clinic already open must recognise itself immediately, and supply
    // must never be described as depending on a project.
    expect(c).toContain("Already seeing patients");
    expect(c).toContain("with no construction project involved");
    expect(c).not.toMatch(/supply (requires|needs) a (project|build)/i);

    // The router comes before every section it routes to.
    const body = page.slice(page.indexOf("export function ClinicSolutionsPage("));
    expect(body.indexOf("<Router />")).toBeGreaterThan(-1);
    for (const section of [
      "<PlanningSection />",
      "<EquipmentSection />",
      "<OngoingSuppliesSection />",
      "<CollaborationSection />",
    ]) {
      expect(body.indexOf("<Router />"), section).toBeLessThan(body.indexOf(section));
    }
    // And it is one control, not three: no second router survives.
    expect(page).not.toContain("hub.entry");
    expect(page).not.toContain("hub.needs");
    expect(page).not.toContain("<OnThisPage");
  });

  it("keeps clinic collaboration distinct from procurement and pharmacy programs non-drug", () => {
    const c = stripComments(read("src/lib/public-site/content/partners.ts"));
    // Clinic collaboration moved to the Clinic Solutions page on 2026-09-10,
    // and it is not left behind in the partners model as dead copy.
    //
    // What is asserted is the rule, not a heading. A "Collaboration is not
    // procurement" box stated it until 2026-09-11; it repeated the section
    // introduction and the Pilots item beside it, and defined the subject by
    // what it is not, which is how a compliance file reads rather than a page.
    // The introduction now says buying needs none of it, and every item
    // carries its own status.
    const clinics = stripComments(read("src/lib/public-site/content/clinics.ts"));
    expect(clinics).toMatch(/(not|none of it is) needed to order supplies/i);
    expect(clinics).toContain("a customer of the store, on that store's own terms");
    expect(clinics).toContain('status: "Proposed"');
    // Nothing proposed may read as a service that is running.
    expect(clinics).toContain("no pilot is running today");
    expect(clinics).toContain("in development and not yet running");
    // And the callout must still render both, not just the headline.
    const callout = bodyOf(
      stripComments(read(`${PUBLIC_DIR}/pages/clinic-solutions.tsx`)),
      "CollaborationSection",
    );
    expect(callout).toContain("{section.text}");
    expect(callout).toContain("{section.note}");
    expect(callout).toContain("{section.status}");
    expect(c).not.toContain("Collaboration is not procurement");
    // The pharmacy partner programme moved to Pharmacy Solutions on
    // 2026-09-10. Its non-drug rule travelled with it and is not left behind.
    const pharmacyContent = stripComments(read("src/lib/public-site/content/pharmacy.ts"));
    expect(pharmacyContent).toContain("Medication and dispensing are outside the proposed scope");
    // The boundary is stated as what LifeSupply would and would not do,
    // rather than as a claim about what a prescription is touched by.
    expect(pharmacyContent).toContain("pharmacist-selected, non-drug supplies");
    expect(pharmacyContent).toContain("product supply and non-clinical fulfilment support");
    expect(c).not.toContain("Medication is excluded from every configuration");
    expect(c).not.toMatch(/referral (fee|bonus|incentive) (is|are) (offered|available)/i);
  });

  it("carries the forward-looking qualification on a permanent anchor, and a status beside every claim", () => {
    const page = stripComments(read(`${PUBLIC_DIR}/pages/investors.tsx`));
    expect(page).toContain('id="disclosures"');
    expect(page).toContain("ir.disclosures.forwardLooking.text");
    expect(page).toContain("ir.disclosures.figures");
    expect(page).toContain("ir.disclosures.offering");
    expect((page.match(/<StatusTag status=/g) ?? []).length).toBeGreaterThanOrEqual(3);
    // Every proposed activity says so where it is described.
    const investors = stripComments(read("src/lib/public-site/content/investors.ts"));
    expect(investors).toContain(
      "These activities are under evaluation and are not currently offered by LifeSupply.",
    );
    // The technology note came off the page on 2026-09-14 (product owner);
    // the priority carries its own "In development" status.
    expect(page).not.toContain("technology.note");
    expect(investors).not.toMatch(
      /predicts? shortages|integrated portals? (is|are) (available|live)|dynamic pricing/i,
    );
  });
});

describe("Stage 6 governed publishing on the public site", () => {
  const publishedClient = () => stripComments(read("src/lib/public-site/published.ts"));

  it("reaches published content only through the fail-closed client, never a database", () => {
    const sources = [
      ...publicComponents(),
      ...CONTENT_MODULES.map((path) => read(path)),
      publishedClient(),
    ];
    for (const source of sources) {
      expect(source).not.toMatch(/@\/server\/db|@prisma\/client|DATABASE_URL|prisma\./);
    }
    for (const route of [
      "src/app/news/page.tsx",
      "src/app/news/[slug]/page.tsx",
      "src/app/resources/[slug]/page.tsx",
    ]) {
      const source = read(route);
      expect(source, route).toContain("@/lib/public-site/published");
      expect(source, route).not.toMatch(/@\/server\/db|@\/server\/public-web\/readers/);
    }
    expect(publishedClient()).toContain("return { ok: false }");
    expect(publishedClient()).toContain("safeParse");
  });

  it("fails closed in every governed section: an outage reads as unavailable, never as empty", () => {
    const page = stripComments(read(`${PUBLIC_DIR}/pages/news.tsx`));
    expect(page).toContain("sections.current.unavailable");
    expect(page).toContain("sections.resources.unavailable");
    expect(page).toContain("export function PublishedUnavailablePage");
    // The published document list: on the news page from 2026-09-09, and on
    // the investor page since 2026-09-13.
    expect(stripComments(read(`${PUBLIC_DIR}/pages/investors.tsx`))).toContain("copy.unavailable");
    for (const route of ["src/app/news/[slug]/page.tsx", "src/app/resources/[slug]/page.tsx"]) {
      expect(read(route), route).toContain("if (!result.ok) return <PublishedUnavailablePage />;");
      expect(read(route), route).toContain("robots: { index: false }");
    }
  });

  it("keeps the published-only rule on the server: readers filter by status and window, routes answer a generic 503", () => {
    const readers = stripComments(read("src/server/public-web/readers.ts"));
    expect(readers).toContain("status: PublicContentStatus.published");
    expect(readers).toContain("isTimeValid(row, now)");
    const http = stripComments(read("src/server/public-web/http.ts"));
    expect(http).toContain('"Public website data is temporarily unavailable."');
    expect(http).toContain('"Cache-Control": "no-store"');
    const workflow = stripComments(read("src/server/public-web/workflow.ts"));
    expect(workflow).toContain("PERMISSIONS.PUBLIC_WEB_APPROVE");
    expect(workflow).toContain("current.preparedById === actor.id");
    expect(workflow).toContain("updatedAt: expectedUpdatedAt");
    expect(workflow).toContain("writeAudit(");
  });

  it("never previews a draft on the public site; the preview route is permission-gated and unindexed", () => {
    const preview = read("src/app/(print)/public-web-preview/[id]/page.tsx");
    expect(preview).toContain("requirePermission(PERMISSIONS.PUBLIC_WEB_EDIT)");
    expect(preview).toContain("robots: { index: false, follow: false }");
    for (const source of [...publicComponents(), publishedClient()]) {
      expect(source).not.toContain("public-web-preview");
    }
  });

  it("adds no migration file: the Render container applies migrations on every deploy", () => {
    const migrations = readdirSync(join(ROOT, "prisma/migrations")).filter(
      (name) =>
        /^\d{14}_/.test(name) &&
        Number(name.slice(0, 14)) > 20260907235000 &&
        !COMMAND_CENTER_MIGRATIONS_SINCE_WEBSITE_STAGES.has(name),
    );
    expect(migrations).toEqual([]);
    expect(
      existsSync(
        join(
          ROOT,
          "docs/website-development/migrations/stage-06-public-web-governance/migration.sql",
        ),
      ),
    ).toBe(true);
  });
});

describe("Stage 7 inquiry capture stays unpublished until its decisions are recorded", () => {
  it("renders the inquiry form on no public page and keeps the contact directory in place", () => {
    for (const source of [
      ...publicComponents().filter((code) => !code.includes("export function InquiryForm")),
      layout(),
      primitives(),
    ]) {
      expect(source).not.toContain("InquiryForm");
      expect(source).not.toContain("inquiry-form");
    }
    for (const route of ["src/app/contact/page.tsx", "src/app/investor-relations/page.tsx"]) {
      expect(read(route), route).not.toContain("inquiry-form");
    }
    const contactContent = stripComments(read("src/lib/public-site/content/contact.ts"));
    expect(contactContent).toContain("intents:");
    expect(stripComments(read(`${PUBLIC_DIR}/pages/contact.tsx`))).not.toContain("<form");
  });

  it("puts no visitor data in URLs, logs, or audit rows, and never trusts a browser recipient", () => {
    const form = stripComments(read(`${PUBLIC_DIR}/inquiry-form.tsx`));
    expect(form).toContain('method: "POST"');
    expect(form).not.toMatch(/searchParams|\?email=|location\.search/);
    expect(form).toContain('sourcePath.split("?")[0]');
    const contract = stripComments(read("src/server/public-inquiry/contract.ts"));
    expect(contract).toContain('"recipient"');
    expect(contract).toContain('"redirect"');
    expect(contract).toContain(".strict()");
    const intake = stripComments(read("src/server/public-inquiry/intake.ts"));
    expect(intake).toContain("redactForLog(record)");
    expect(intake).not.toMatch(/afterData:\s*record\b|contact\.email/);
    const delivery = stripComments(read("src/server/public-inquiry/delivery.ts"));
    expect(delivery).toContain('lastError: "Delivery failed"');
  });

  it("adds no migration file and ships the inquiry table as a prepared artifact", () => {
    const migrations = readdirSync(join(ROOT, "prisma/migrations")).filter(
      (name) =>
        /^\d{14}_/.test(name) &&
        Number(name.slice(0, 14)) > 20260907235000 &&
        !COMMAND_CENTER_MIGRATIONS_SINCE_WEBSITE_STAGES.has(name),
    );
    expect(migrations).toEqual([]);
    expect(
      existsSync(
        join(ROOT, "docs/website-development/migrations/stage-07-public-inquiry/migration.sql"),
      ),
    ).toBe(true);
    expect(stripComments(read("src/server/public-inquiry/store.ts"))).toContain(
      "to_regclass('public.public_inquiries')",
    );
  });

  it("leaves the privacy page unchanged because no collection is live", () => {
    const privacy = stripComments(read("src/lib/public-site/content/policies.ts"));
    expect(privacy).toContain(
      "There is no form, no account, no newsletter sign-up, and no inquiry intake on this site.",
    );
  });
});

/**
 * Website consolidation, stage 1 (2026-09-10).
 *
 * Four addresses were retired into sections of two pages. The failure modes
 * that matters here are silent: a redirect that lands on a fragment nothing
 * renders, an internal link still pointing at a retired address, or a
 * section that only reveals itself once JavaScript runs. None of the three
 * shows up in a type check, and the first two look fine until someone
 * follows the link.
 */
describe("website consolidation: sections, redirects and deep links", () => {
  const PAGES_BY_ROUTE: Record<string, string> = {
    [LIFE_SUPPLY_ROUTES.home]: `${PUBLIC_DIR}/pages/home.tsx`,
    [LIFE_SUPPLY_ROUTES.operations]: `${PUBLIC_DIR}/pages/operations.tsx`,
    [STAGE_3_ROUTES.clinicSolutions]: `${PUBLIC_DIR}/pages/clinic-solutions.tsx`,
    [PHARMACY_ROUTES.hub]: `${PUBLIC_DIR}/pages/pharmacy.tsx`,
    [LIFE_SUPPLY_ROUTES.connectedCare]: `${PUBLIC_DIR}/pages/connected-care.tsx`,
    [METABOLIC_ROUTES.hub]: `${PUBLIC_DIR}/pages/metabolic.tsx`,
    [LIFE_SUPPLY_ROUTES.contact]: `${PUBLIC_DIR}/pages/contact.tsx`,
    [LIFE_SUPPLY_ROUTES.about]: `${PUBLIC_DIR}/pages/team-sections.tsx`,
    [LIFE_SUPPLY_ROUTES.investorRelations]: `${PUBLIC_DIR}/pages/investors.tsx`,
  };

  it("renders every section anchor the registry declares", () => {
    for (const [route, anchors] of Object.entries(SECTION_ANCHORS)) {
      const file = PAGES_BY_ROUTE[route];
      // A page that declares anchors but has no component here would sail
      // through the loop silently, so the mapping is asserted, not assumed.
      expect(file, route).toBeTruthy();
      // Attribute lines wrap under the formatter, so the check reads the
      // source with its whitespace collapsed: the rule is that the anchor is
      // on the section, not that it fits on one line.
      const source = stripComments(read(file!)).replace(/\s+/g, " ");
      for (const anchor of anchors) {
        // The whole section is the target, not a heading floating above its
        // own content, so a reader who follows a redirect lands on the block.
        // The eight pathway anchors come from one mapped component rather
        // than eight literals, so that form counts too.
        // Consolidation can nest a visible target inside its owning section.
        // It must remain a real container, never an anchor on closed content.
        const literal = new RegExp(
          `<(?:AnchoredSection|section|article|div)\\b[^>]*\\bid="${anchor}"`,
        ).test(source);
        const mapped =
          ((KIT_SLUGS as readonly string[]).includes(anchor) &&
            source.includes("id={kit.slug}") &&
            /metabolic\.kits\.(map|filter)/.test(source)) ||
          (route === LIFE_SUPPLY_ROUTES.operations &&
            ["lifesupply", "wellmart-medical", "balkowitsch"].includes(anchor) &&
            source.includes(`: "${anchor}"`) &&
            source.includes("id={STORE_ANCHORS[key]}") &&
            source.includes("<StoreProfile record={record}")) ||
          // The four profile anchors likewise come from one mapped component.
          ((PROFILE_ANCHORS as readonly string[]).includes(anchor) &&
            source.includes("id={profile.anchor}") &&
            source.includes("team.legacyProfiles.map"));
        // A profile is a dialog since 2026-09-11, opened by `:target` in CSS
        // alone, so a deep link still reveals it with JavaScript disabled.
        if ((PROFILE_ANCHORS as readonly string[]).includes(anchor)) {
          expect(read(CSS)).toMatch(/\.lsh-profile-dialog:target\s*\{/);
          expect(source).toContain('role="dialog"');
        }
        expect(literal || mapped, `${route}#${anchor}`).toBe(true);
      }
    }
  });

  it("keeps every Medical fragment target outside closed details after consolidation", () => {
    const source = stripComments(read(`${PUBLIC_DIR}/pages/operations.tsx`));
    let disclosureDepth = 0;
    const anchors = new Set<string>();
    for (const token of source.matchAll(
      /<details\b|<\/details>|<(?:AnchoredSection|section|article|div)\b[^>]*\bid=(?:"([^"]+)"|\{STORE_ANCHORS\[key\]\})[^>]*>/g,
    )) {
      if (token[0].startsWith("<details")) disclosureDepth += 1;
      else if (token[0] === "</details>") disclosureDepth -= 1;
      else {
        expect(disclosureDepth, token[1] ?? "store profile").toBe(0);
        if (token[1]) anchors.add(token[1]);
        else
          for (const anchor of ["lifesupply", "wellmart-medical", "balkowitsch"])
            anchors.add(anchor);
      }
    }
    expect(disclosureDepth).toBe(0);
    for (const anchor of SECTION_ANCHORS[LIFE_SUPPLY_ROUTES.operations] ?? []) {
      expect(anchors.has(anchor), anchor).toBe(true);
    }
  });

  it("clears the sticky header on every anchor target and needs no JavaScript to do it", () => {
    const code = onThisPage();
    // `scroll-mt` is what keeps a jumped-to heading from sitting under the
    // sticky header. It belongs on the target, not on the navigation.
    expect(code).toContain("scroll-mt-24");
    // Plain anchors: real text for a screen reader, and the browser's own
    // fragment handling does the scrolling. No scripted scroll, no handler,
    // and nothing that makes the section a client component.
    expect(code).toContain("href={item.href}");
    expect(code).not.toMatch(/onClick|scrollIntoView|useEffect|"use client"/);
    expect(code).toContain("aria-label={label}");
  });

  it("links to the destination directly, never to an address that now redirects", () => {
    const retired = Object.values(CONSOLIDATED_ROUTES);
    for (const file of [...publicComponentFiles(), ...publicContentFiles()]) {
      const source = stripComments(read(file));
      for (const path of retired) {
        // The unslashed form too, since that is the canonical shape a
        // hand-written href would most plausibly take.
        for (const form of [path, path.replace(/\/$/, "")]) {
          expect(source, `${file} → ${form}`).not.toContain(`"${form}"`);
          expect(source, `${file} → ${form}`).not.toContain(`href="${form}`);
        }
      }
    }
  });

  it("redirects every retired address permanently, by exact path, to a real fragment", () => {
    const config = stripComments(read("next.config.ts"));
    const destinations: Record<string, string> = {
      "/shop": "/medical-supply-solutions#stores",
      "/clinic-solutions/equipment": "/clinic-solutions#equipment",
      "/clinic-solutions/ongoing-supplies": "/clinic-solutions#ongoing-supplies",
      "/partners/clinics": "/clinic-solutions#collaboration",
      "/partners/pharmacies": "/pharmacy-solutions#partner-program",
      "/metabolic-health/care-kits": "/metabolic-health#pathways",
      "/metabolic-health/refills": "/metabolic-health#replenishment",
      "/partners": "/contact#business-inquiries",
      "/abdul-ladha": "/about-us#abdul-ladha",
      "/keith-dolo-2": "/about-us#keith-dolo",
      "/barrett-e-g-sleeman": "/about-us#barrett-sleeman",
      "/david-vogt": "/about-us#david-vogt",
      // Every pathway address keeps its slug as its anchor.
      ...Object.fromEntries(
        KIT_SLUGS.map((slug) => [
          `/metabolic-health/care-kits/${slug}`,
          `/metabolic-health#${slug}`,
        ]),
      ),
    };
    for (const [from, to] of Object.entries(destinations)) {
      expect(config, from).toContain(`source: "${from}"`);
      expect(config, to).toContain(`destination: "${to}"`);
    }
    // The `/partners` hazard, asserted rather than trusted: retiring the
    // clinic child must never be written as a prefix match, because
    // `/partners/suppliers` and `/partners/acquisitions` are retained pages.
    expect(config).not.toMatch(/source: "\/partners\/?(:path\*|\*)/);
    expect(config).not.toContain('source: "/clinic-solutions/:path*"');
    // Acquisitions is a retained page and must never be swept up by a rule
    // aimed at one of its siblings. Suppliers became a section of Medical
    // Supply Solutions on 2026-09-12 and redirects by its own exact path, so
    // the rule that retires it must name it and nothing else.
    expect(config).not.toContain('source: "/partners/acquisitions"');
    expect(existsSync(join(ROOT, "src/app/partners/acquisitions/page.tsx"))).toBe(true);
    expect(config).toContain('source: "/partners/suppliers"');
    expect(config).toContain('destination: "/medical-supply-solutions#suppliers"');
    expect(existsSync(join(ROOT, "src/app/partners/suppliers/page.tsx"))).toBe(false);
    // And the retired route files are actually gone, so nothing serves a 200
    // at an address that is supposed to redirect.
    for (const gone of [
      "src/app/shop/page.tsx",
      "src/app/clinic-solutions/equipment/page.tsx",
      "src/app/clinic-solutions/ongoing-supplies/page.tsx",
      "src/app/partners/clinics/page.tsx",
      "src/app/partners/pharmacies/page.tsx",
      "src/app/metabolic-health/care-kits/page.tsx",
      "src/app/metabolic-health/care-kits/[kit]/page.tsx",
      "src/app/metabolic-health/refills/page.tsx",
      "src/app/partners/page.tsx",
      "src/app/[slug]/page.tsx",
    ]) {
      expect(existsSync(join(ROOT, gone)), gone).toBe(false);
    }
  });

  it("renders the Solutions menu without a page behind it, reachable without hover", () => {
    const layout = stripComments(read(LAYOUT));
    // A group with no hub renders its label as the disclosure button rather
    // than as a link that goes nowhere, and its panel has no "Overview" row.
    expect(layout).toContain("group.href === null");
    // The menu never depends on hover: a real button with aria-expanded and
    // aria-controls drives it, on desktop and in the mobile panel alike.
    expect((layout.match(/aria-expanded=\{/g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(layout).toContain("aria-controls={`lsh-menu-${group.key}`}");
    expect(layout).toContain("aria-controls={`lsh-mobile-group-${group.key}`}");
    // Escape closes the actual desktop state and returns focus to its trigger.
    const desktop = bodyOf(layout, "NavGroupMenu");
    expect(desktop).toMatch(
      /event\.key !== "Escape"[\s\S]*?closePanel\(\);[\s\S]*?triggerRef\.current\?\.focus\(\)/,
    );
    // No `/solutions` route file was created for a menu that is only a menu.
    expect(existsSync(join(ROOT, "src/app/solutions"))).toBe(false);
  });

  it("carries the content of every retired page into the section that replaced it", () => {
    const clinics = stripComments(read("src/lib/public-site/content/clinics.ts"));
    const businesses = stripComments(read("src/lib/public-site/content/businesses.ts"));
    // Equipment: the quote request and the catalogue boundary.
    expect(clinics).toContain("What a quote request needs");
    expect(clinics).toContain("priced by quote rather than listed");
    // Ongoing supplies: the published categories a practice can actually buy.
    expect(clinics).toContain("What a practice can source");
    expect(clinics).toContain("https://lifesupply.ca/clinic-supplies/");
    // Collaboration and the design partnership, with their statuses intact
    // and distinct: one is proposed, the other is available today.
    for (const status of ["Proposed", "Available through LifeSupply Clinics"]) {
      expect(clinics, status).toContain(status);
    }
    expect(
      bodyOf(stripComments(read(`${PUBLIC_DIR}/pages/clinic-solutions.tsx`)), "PlanningSection"),
    ).toContain("{hub.planning.partnershipStatus}");
    // Nothing is sold on this site. The sentence that said so was one of
    // several near-identical warnings the consolidation removed on
    // 2026-09-12; the page now says it once, where a visitor is choosing a
    // store, and again where ordering is explained.
    expect(businesses).toContain("Purchases are completed on the store’s website.");
    expect(businesses).toContain("Checkout takes place on that store’s website.");
    expect(businesses).toContain("the store where you purchased");
  });

  it("keeps every pathway whole after the eight pages became eight sections", () => {
    const page = stripComments(read(`${PUBLIC_DIR}/pages/metabolic.tsx`));
    // Each part the pathway pages carried is rendered by the section that
    // replaced them. Dropping any one of these would lose information that
    // only existed on a page that no longer answers.
    for (const part of [
      "{kit.audience}",
      "kit.roles.map",
      "kit.compatibility.map",
      "kit.exclusions.map",
      "<BrowseLinks kit={kit} />",
      "items={kit.faqs}",
    ]) {
      expect(page, part).toContain(part);
    }
    // Replenishment and the pharmacy programme likewise. The Today / In
    // development pair and the substitutions line were removed on 2026-09-12
    // (product owner) and kept unpublished; the section is now its heading,
    // the three item roles and the rhythm, and none of it may offer a
    // subscription.
    expect(page).not.toContain("{refills.today.text}");
    expect(page).not.toContain("{refills.later.text}");
    expect(page).not.toContain("{refills.substitutions}");
    expect(page).toContain("<SupplyRolesDiagram roles={refills.roles} />");
    expect(page).toMatch(/eyebrow=\{refills\.eyebrow\}/);
    expect(page).not.toMatch(/subscription|auto-?ship|recurring order/i);
    const pharmacyPage = stripComments(read(`${PUBLIC_DIR}/pages/pharmacy.tsx`));
    // One operating model since 2026-09-13 (product owner), four steps, with
    // the complaints-and-recalls block still unpublished.
    expect(pharmacyPage).toContain("programs.steps.map(");
    expect(pharmacyPage).not.toContain(".responsibilities");
    expect(pharmacyPage).toContain("closing.actions.map(");
    // And a pathway is still never sold: it is a configurable starting point.
    const content = stripComments(read("src/lib/public-site/content/metabolic.ts"));
    expect(content).toMatch(/configurable starting point rather than a product/);
    expect(page).not.toMatch(/add to cart|buy now|subscribe/i);
  });
});

describe("Medical Supply Solutions as the commercial proposition (2026-09-13)", () => {
  const content = () => stripComments(read("src/lib/public-site/content/businesses.ts"));
  const page = () => stripComments(read(`${PUBLIC_DIR}/pages/operations.tsx`));
  const explorer = () => stripComments(read(`${PUBLIC_DIR}/category-explorer.tsx`));
  const chart = () => stripComments(read(`${PUBLIC_DIR}/demographic-chart.tsx`));
  const portal = () => stripComments(read(`${PUBLIC_DIR}/portal-concept.tsx`));
  /** One top-level block of the hub, by key, for section-scoped assertions. */
  const blockOf = (name: string) => {
    const source = content();
    const from = source.indexOf(`\n    ${name}: {`);
    expect(from, name).toBeGreaterThan(-1);
    const rest = source.slice(from + 1);
    const next = rest.slice(1).search(/\n {4}[a-zA-Z]+: \{/);
    return next === -1 ? rest : rest.slice(0, next + 1);
  };

  it("states the current-versus-proposed status once, and renders it once", () => {
    // One visible statement introduces the consolidated proposed-tool block,
    // before any closed capability or portal disclosure. The earlier supply
    // review retains its own conditional description and separate-terms note.
    const statement = "are proposed capabilities in development";
    expect((content().match(new RegExp(statement, "g")) ?? []).length).toBe(1);
    expect((page().match(/hub\.status\.text/g) ?? []).length).toBe(1);
    const proposed = page().slice(page().indexOf('id="technology"'));
    expect(proposed.indexOf("hub.status.text")).toBeGreaterThan(-1);
    expect(proposed.indexOf("hub.status.text")).toBeLessThan(proposed.indexOf("<details"));
    expect(page()).toContain("description={hub.professional.paragraphs}");
    expect(page()).toContain("{hub.professional.note}");
    expect(blockOf("professional")).toContain("looking to develop purchasing arrangements");
    expect(blockOf("professional")).toContain("must be agreed separately");
  });

  it("prioritizes five commercial navigation jobs before subordinate development detail", () => {
    expect(businesses.hub.sections.map((item) => item.href)).toEqual([
      "#categories",
      "#stores",
      "#professional-buyers",
      "#technology",
      "#suppliers",
    ]);
    const sequence = [
      'id="categories"',
      'id="stores"',
      'id="professional-buyers"',
      'id="technology"',
      'id="suppliers"',
    ];
    for (const [index, anchor] of sequence.entries()) {
      expect(page().indexOf(anchor), anchor).toBeGreaterThan(-1);
      if (index > 0)
        expect(page().indexOf(anchor), anchor).toBeGreaterThan(
          page().indexOf(sequence[index - 1]!),
        );
    }
    expect(page()).toContain("<SectionNav items={hub.sections}");
    const portalSection = page().slice(
      page().indexOf('id="portals"'),
      page().indexOf('id="foundation"'),
    );
    expect(portalSection.indexOf("{hub.portal.title}")).toBeLessThan(
      portalSection.indexOf("<details"),
    );
    expect(portalSection.indexOf("<PortalConcept")).toBeGreaterThan(
      portalSection.indexOf("<details"),
    );
    expect(portalSection.indexOf("<PortalConcept")).toBeLessThan(
      portalSection.indexOf("</details>"),
    );
    expect(portalSection.indexOf("action={hub.portal.action")).toBeGreaterThan(
      portalSection.indexOf("</details>"),
    );
  });

  it("writes every technology and portal capability conditionally, and never as a guarantee", () => {
    for (const name of ["technology", "portal", "professional"]) {
      const block = blockOf(name);
      expect(block, name).toMatch(/\b(would|could|aim to|propose|proposed|looking to)\b/);
    }
    for (const banned of [
      /predicts? shortages/i,
      /never runs? out/i,
      /\bensures?\b/i,
      /\bguarantee/i,
      /lowest price/i,
      /guaranteed savings/i,
      /dynamic pricing/i,
      /portals? (is|are) (available|live|offered)/i,
      /\bsubscription\b/i,
      /\bAI\b/,
      /dedicated account (manager|management)/i,
    ]) {
      expect(content(), String(banned)).not.toMatch(banned);
    }
    // Pricing is disciplined management, never a function of a customer's
    // urgency or vulnerability.
    expect(blockOf("technology")).not.toMatch(/vulnerab|urgen(t|cy)/i);
    expect(blockOf("technology")).toContain("Pricing intelligence and purchasing efficiency.");
  });

  it("names target organization types, never existing contracts or customers", () => {
    const customers = blockOf("customers");
    expect(customers).toContain("clinic groups, rehabilitation practices");
    expect(content()).not.toMatch(/our (institutional |clinic )?(customers|clients) include/i);
    expect(content()).not.toMatch(/\b(signed|under contract|contracted with)\b/i);
    expect(content()).not.toMatch(/testimonial|case study/i);
  });

  it("carries only the published demographic figures, and no market growth or forecast", () => {
    // The five percentages and two population counts on the chart are the
    // ones recorded in docs/website-content-evidence.md, "Market context".
    const market = blockOf("market");
    const percentages = [...market.matchAll(/(\d+(?:\.\d+)?)\s?%/g)].map((m) => m[1]);
    for (const value of percentages) expect(["19.5", "38.6", "16.8"], value).toContain(value);
    const values = [...market.matchAll(/value: (\d+(?:\.\d+)?)/g)].map((m) => m[1]);
    expect(values.sort()).toEqual(["16.9", "19.0", "19.5", "40.3", "55.8"].sort());
    for (const banned of [
      /\bCAGR\b/,
      /\bbillion\b/i,
      /market (size|growth|value)/i,
      /\brevenue\b/i,
      /sales growth/i,
      /(will|would|projected to) (grow|increase|reach) (by|to) \d/i,
    ]) {
      expect(market, String(banned)).not.toMatch(banned);
    }
    // Geography, date and source on the chart; historical and projection told apart.
    for (const required of ["Canada", "United States", "Statistics Canada", "U.S. Census Bureau"]) {
      expect(market).toContain(required);
    }
    expect(market).toContain("Historical: census counts and population estimates");
    expect(market).toContain("Projection: direction only");
    // The projection is a dashed outline with no number in it, and the bars
    // grow in while the figures beside them stay as static text.
    expect(chart()).toContain("border-dashed");
    expect(chart()).toContain("<GrowBar");
    expect(chart()).not.toContain("CountUp");
    const projection = market.match(/projection: \{[^}]*\}/)?.[0] ?? "";
    expect(projection).not.toBe("");
    expect(projection).not.toMatch(/value:|\d+(\.\d+)?\s?%/);
    // The owning Investors page draws the chart. Medical retains the market
    // fragment and a registered pointer, not a second copy of its figures.
    expect(page()).not.toContain("<DemographicChart");
    expect(page()).not.toContain("hub.market.chart");
    expect(page()).toContain('id="market"');
    expect(page()).toContain('action="market_context_section"');
    expect(stripComments(read(`${PUBLIC_DIR}/pages/investors.tsx`))).toContain(
      "<DemographicChart data={ir.market.chart} />",
    );
  });

  it("resolves every explorer category from the registry, in the document, without a details list on the profiles", () => {
    // All eight tiles are rendered whichever filter is on; the filter only
    // sets `hidden`, and the buttons carry their pressed state.
    expect(explorer()).toContain("hidden={!isShown(item)}");
    expect(explorer()).toContain("aria-pressed={pressed}");
    expect(explorer()).toContain('aria-live="polite"');
    expect(explorer()).not.toMatch(/https?:\/\//);
    // The store profile no longer expands a category list of its own.
    expect(bodyOf(page(), "StoreProfile")).not.toContain("<details");
    // Pictures illustrate a category and are never a product for sale.
    expect(blockOf("categories")).toContain("They are not specific products");
  });

  it("labels the portal concept as a concept, shows no money and no patient, and keeps its views in the document", () => {
    expect(content()).toContain("Illustrative portal concept — proposed capabilities");
    expect(page()).toContain("label={hub.portal.concept.label}");
    expect(portal()).toContain('role="tablist"');
    expect((portal().match(/role="tabpanel"/g) ?? []).length).toBe(3);
    expect((portal().match(/hidden=\{enhanced && view !== "/g) ?? []).length).toBe(3);
    for (const banned of [
      /\$\s?\d/,
      /patient/i,
      /\bDr\.?\b/,
      /<form[\s>]/,
      /<select\b/,
      /<input\b/,
    ]) {
      expect(portal(), String(banned)).not.toMatch(banned);
    }
    // The portal is a digital service, told apart from clinic construction.
    expect(blockOf("portal")).toContain(
      "separate from the physical clinic design and construction",
    );
    expect(blockOf("portal")).toContain("would be developed and agreed separately");
  });

  it("server-renders all three portal views without inert tab controls in both demonstration sets", () => {
    for (const demo of ["clinic", "pharmacy"] as const) {
      const markup = renderToStaticMarkup(
        createElement(PortalConcept, {
          demo,
          ...businesses.hub.portal.concept,
        }),
      );
      expect(markup).not.toContain("data-enhanced=");
      const panels = [...markup.matchAll(/<div\b[^>]*role="tabpanel"[^>]*>/g)].map(
        (match) => match[0],
      );
      expect(panels, demo).toHaveLength(3);
      for (const panel of panels) {
        expect(panel, demo).not.toMatch(/\bhidden(?:=|\s|>)/);
        expect(panel, demo).not.toMatch(/class="hidden(?:\s|")/);
        expect(panel, demo).toContain('class="grid');
      }
      expect(markup).toMatch(
        /<div\b[^>]*data-portal-controls="(?:true)?"[^>]*hidden=""[^>]*class="hidden/,
      );
      for (const heading of [
        "Approved catalogue",
        "Approval queue",
        "Order history",
        "Activity",
        "Spending summary",
      ]) {
        expect(markup, `${demo}: ${heading}`).toContain(heading);
      }
      expect(markup).toContain(businesses.hub.portal.concept.label);
      expect(markup).toContain(businesses.hub.portal.concept.note);
    }
    expect(portal()).toContain("useSyncExternalStore(");
    expect(portal()).toContain("const getEnhancedSnapshot = () => true;");
    expect(portal()).toContain("const getServerEnhancedSnapshot = () => false;");
    expect(portal()).toContain("data-enhanced={enhanced || undefined}");
  });

  it("retains keyboard tab selection and focus after the portal is enhanced", () => {
    const source = portal();
    for (const key of ["ArrowRight", "ArrowLeft", "Home", "End"])
      expect(source).toContain(`${key}:`);
    expect(source).toContain("event.preventDefault()");
    expect(source).toContain("setView(target)");
    expect(source).toContain("document.getElementById(`${id}-tab-${target}`)?.focus()");
    expect(source).toContain("aria-selected={selected}");
    expect(source).toContain("aria-controls={`${id}-panel-${key}`}");
    expect(source).toContain("tabIndex={selected ? 0 : -1}");
    for (const view of ["catalogue", "purchasing", "reporting"]) {
      expect(source).toContain(`aria-labelledby={\`\${id}-tab-${view}\`}`);
    }
    expect((source.match(/tabIndex=\{0\}/g) ?? []).length).toBe(3);
  });

  it("closes on shop and purchasing actions, with the proposed portal enquiry beside its explanation", () => {
    const closing = blockOf("closing");
    expect(closing).toContain('shopHref: "#stores"');
    expect(closing).toContain('purchasingAction: "institutional_purchasing"');
    expect(page()).toContain("href={hub.closing.shopHref}");
    expect(page()).toContain("action={hub.closing.purchasingAction as ActionKey}");
    expect(page()).not.toContain("hub.closing.portalAction");
    expect(blockOf("portal")).toContain('action: "portal_inquiry"');
    expect(blockOf("portal")).toContain("proposed next step");
    expect(page()).toContain("{hub.portal.paragraphs[0]}");
    expect(page()).toContain("action={hub.portal.action as ActionKey}");
    expect(blockOf("portal")).toContain(
      "No live product, organization, account, or order is shown.",
    );
    const actions = stripComments(read("src/lib/public-site/actions.ts"));
    expect(actions).toContain('"Dedicated supply portal (proposed capability)"');
  });
});

describe("static footer brand selection (enterprise slice 1)", () => {
  const marquee = () => stripComments(read(`${PUBLIC_DIR}/supplier-marquee.tsx`));
  const css = () => read("src/styles/globals.css");

  it("renders the registry through next/image, announces each brand once, and says carried rather than partners", () => {
    expect(marquee()).toContain('from "next/image"');
    expect(marquee()).not.toMatch(/<img[\s>]/);
    expect(marquee()).toContain("SUPPLIER_LOGOS.slice(0, 6).map(");
    expect(marquee()).toContain("alt={logo.name}");
    const markup = renderToStaticMarkup(
      createElement(SupplierMarquee, {
        label: "Brands carried across our stores",
      }),
    );
    expect(markup.match(/<li\b/g)).toHaveLength(6);
    expect(markup.match(/<img\b/g)).toHaveLength(6);
    for (const logo of SUPPLIER_LOGOS.slice(0, 6)) {
      const encodedName = logo.name.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
      expect(markup.split(`alt="${encodedName}"`).length - 1, logo.name).toBe(1);
      expect(marquee()).toContain("width={logo.width}");
      expect(marquee()).toContain("height={logo.height}");
    }
    expect(markup).not.toContain('aria-hidden="true"');
    expect(marquee()).not.toMatch(/<Track\b|function Track\b/);
    expect(marquee()).not.toContain("/lsh/logos/");
    // The label is the layout's, and it never claims a partnership.
    expect(layout()).toContain('label="Brands carried across our stores"');
    for (const source of [marquee(), layout()]) {
      expect(source).not.toMatch(/supply partners|our partners|partner(ed|ship) with/i);
    }
    // At the top of the footer, before its columns.
    const footer = layout().slice(layout().indexOf("<footer"));
    expect(footer.indexOf("<SupplierMarquee")).toBeGreaterThan(-1);
    expect(footer.indexOf("<SupplierMarquee")).toBeLessThan(footer.indexOf("Operating brands"));
  });

  it("reflows the same static selection for every motion preference, without a duplicate belt", () => {
    expect(marquee()).toContain("grid-cols-3");
    expect(marquee()).toContain("sm:grid-cols-6");
    expect(marquee()).toContain("min-w-0");
    expect(marquee()).toContain("max-w-full");
    expect(marquee()).not.toMatch(
      /lsh-marquee-(belt|copy)|animate-|motion\.|useEffect|requestAnimationFrame/,
    );
    expect(css()).not.toMatch(
      /@keyframes lsh-marquee|animation:\s*lsh-marquee|\.lsh-marquee-(belt|copy)/,
    );
    expect(css()).toMatch(
      /\.lsh-shell \[data-supplier-marquee\] img\s*\{[^}]*max-width: 100%;[^}]*object-fit: contain;/,
    );
  });
});

describe("Connected Care Vision (2026-09-13)", () => {
  const content = () => stripComments(read("src/lib/public-site/content/connected-care.ts"));
  const page = () => stripComments(read(`${PUBLIC_DIR}/pages/connected-care.tsx`));
  const section = () =>
    stripComments(read(`${PUBLIC_DIR}/connected-care/connected-care-section.tsx`));
  const node = () => stripComments(read(`${PUBLIC_DIR}/connected-care/business-node.tsx`));
  const lines = () => stripComments(read(`${PUBLIC_DIR}/connected-care/connection-layer.tsx`));

  it("states the vision with its status on every part, and offers nothing", () => {
    const copy = content();
    expect(copy).toContain("A long-term development vision.");
    expect(copy).toContain("not currently offered by LifeSupply");
    expect(copy).toContain(
      "does not require LifeSupply to own every participating business or employ every professional",
    );
    // Every participant, sequence step and section carries a status.
    expect((copy.match(/status: "/g) ?? []).length).toBeGreaterThanOrEqual(13);
    expect(page()).toContain("status={hero.status}");
    // Objectives, never demonstrated improvements; revenue never added together.
    expect(copy).toContain("not proven improvements in outcomes, cost, or waiting times");
    expect(copy).toContain("These opportunities are not additive");
    expect(copy).not.toMatch(/\b(will|has|have) (improve|reduce|deliver|generate)/i);
    expect(copy).not.toMatch(/\bwe (will|are going to) (launch|open|acquire)\b/i);
    expect(copy).not.toMatch(/has acquired|have acquired|we are acquiring/i);
    expect(copy).not.toMatch(/\bsynerg/i);
  });

  it("keeps professional decisions independent, access unguaranteed, and information limited", () => {
    const copy = content();
    expect(copy).toContain("access does not guarantee a prescription or a particular treatment");
    expect(copy).toContain("Clinical decisions remain with qualified professionals");
    expect(copy).toContain("Product supply is separate from prescribing and dispensing.");
    expect(copy).toContain("a person would remain free to use any pharmacy");
    expect(copy).toContain("No connection would give a supply system a complete medical record.");
    expect(copy).toContain("Virtual care would include appropriate in-person pathways.");
    expect(copy).toContain("preserves professional judgment and patient choice");
  });

  it("makes compounding a conditional branch, states the premise correctly, and keeps research outside the flow", () => {
    const copy = content();
    expect(copy).toContain("where appropriate and permitted, patient-specific compounding");
    expect(copy).toContain("No acquisition has been made");
    expect(copy).toContain("Conditional branch: eligible compounding");
    expect(copy).toContain(
      "A pharmacy acquisition does not itself establish permission to compound",
    );
    expect(copy).toContain("Compounded preparations are not approved drugs");
    expect(copy).toContain("A permission in one country is not a permission in the other.");
    expect(copy).toContain(
      "Peptide synthesis, research, and regulated manufacturing would be evaluated separately",
    );
    expect(copy).toContain("Research activity is not a route to commercially available treatment.");
    expect(copy).not.toMatch(/when (Health Canada|the FDA) (allows|permits|approves)/i);
    expect(copy).not.toMatch(/order peptides|join the waitlist/i);
    // The branch renders inside the journey, attached to the pharmacy step.
    expect(page()).toContain("index + 1 === example.branch.step");
  });

  it("draws the diagram from one typed configuration, with written statuses, native disclosures and decorative connectors", () => {
    const copy = content();
    expect(page()).toContain("<ConnectedCareSection diagram={diagram} />");
    expect(page()).not.toContain("ConnectedCareModel");
    // The patient at the centre; two existing businesses on the left, two
    // proposed capabilities on the right; the platform proposed; each status written.
    expect(copy).toContain('title: "Patient needs"');
    for (const key of ["supplies", "clinic", "care", "pharmacy"]) {
      expect(copy).toContain(`key: "${key}"`);
    }
    expect((copy.match(/status: "Existing operations"/g) ?? []).length).toBe(2);
    expect(copy).toContain('status: "Proposed connections"');
    expect(copy).toContain('status: "Under evaluation"');
    expect(copy).toContain('status: "Proposed platform"');
    expect(copy).toContain("Prescription when clinically appropriate");
    // The three store names are the registry's, and the clinics business is named once.
    for (const name of [
      "LifeSupply",
      "Wellmart Medical",
      "Balkowitsch Worldwide",
      "LifeSupply Clinics",
    ]) {
      expect(copy).toContain(`"${name}"`);
    }
    // Interaction is restrained and native: pressed buttons, details elements,
    // a polite live region, Escape to clear, and no image, form or modal.
    expect(node()).toContain("aria-pressed={selected}");
    expect(node()).toContain("<details");
    expect(section()).toContain('"Escape"');
    expect(section()).toContain("<details");
    expect(stripComments(read(`${PUBLIC_DIR}/connected-care/technology-foundation.tsx`))).toContain(
      'aria-live="polite"',
    );
    for (const file of [section(), node(), lines()]) {
      expect(file).not.toMatch(/<img|next\/image|<form[\s>]|<input\b|role="dialog"/);
    }
    // Connectors are measured from the real cards, hidden from assistive
    // technology, dashed for anything proposed, and never routed through a card.
    expect(lines()).toContain("ResizeObserver");
    expect(lines()).toContain('aria-hidden="true"');
    expect(stripComments(read(CSS))).toContain("stroke-dasharray: 6 5");
    expect(stripComments(read(CSS))).toContain("@container (min-width: 1100px)");
    expect(stripComments(read(CSS))).toContain("@container (min-width: 640px)");
    // Research, synthesis and manufacturing stay outside the patient-care flow.
    expect(copy).toContain("sit outside the ordinary patient-care flow");
    expect(copy).toContain("Illustrative development vision.");
  });

  it("is in the Solutions menu, set apart, and linked from Home, About, Investors, Pharmacy and Metabolic", () => {
    const routes = stripComments(read(ROUTES_FILE));
    expect(routes).toContain('connectedCare: "/connected-care/"');
    expect(routes).toContain("navSeparated: true");
    expect(layout()).toContain("link.separated");
    expect(stripComments(read("src/lib/public-site/content/home.ts"))).toContain(
      'action: "connected_care"',
    );
    expect(stripComments(read(`${PUBLIC_DIR}/pages/about.tsx`))).toContain(
      'action="connected_care"',
    );
    expect(stripComments(read("src/lib/public-site/content/investors.ts"))).toContain(
      'action: "connected_care"',
    );
    expect(stripComments(read("src/lib/public-site/content/pharmacy.ts"))).toContain(
      'visionAction: "connected_care"',
    );
    expect(stripComments(read("src/lib/public-site/content/metabolic.ts"))).toContain(
      '"connected_care"',
    );
  });
});

describe("the archived homepage section clip (enterprise slice 1)", () => {
  // The prior site's home-page video, cut to its first fourteen seconds at
  // the product owner's direction, remains archived with its content record.
  // It is no longer on active Home; the reusable clip remains silent,
  // decorative, never looped, with a poster for reduced motion if reused.
  const ASSETS = {
    webm: "public/lsh/video/home-intro.webm",
    mp4: "public/lsh/video/home-intro.mp4",
    poster: "public/lsh/video/home-intro-poster.jpg",
  };

  it("ships the clip in both containers and the poster, within the byte budget", () => {
    for (const rel of Object.values(ASSETS)) expect(existsSync(join(ROOT, rel)), rel).toBe(true);
    expect(fileSize(ASSETS.webm)).toBeLessThan(3_000_000);
    expect(fileSize(ASSETS.mp4)).toBeLessThan(3_500_000);
    expect(fileSize(ASSETS.poster)).toBeLessThan(400_000);
    const c = stripComments(read("src/lib/public-site/content/home.ts"));
    for (const rel of Object.values(ASSETS)) expect(c).toContain(`"${rel.replace(/^public/, "")}"`);
    expect({
      width: homepage.whoWeDoVideo.posterWidth,
      height: homepage.whoWeDoVideo.posterHeight,
    }).toEqual(jpegSize(ASSETS.poster));
  });

  it("retains silent one-shot playback and reduced-motion protection but is not rendered on active Home", () => {
    const code = stripComments(read(`${PUBLIC_DIR}/section-video.tsx`));
    expect(code).toContain('aria-hidden="true"');
    expect(code).toMatch(/<video[\s\S]*?\bautoPlay\b[\s\S]*?\bmuted\b[\s\S]*?\bplaysInline\b/);
    expect(code).not.toMatch(/\bloop\b/);
    expect(code).not.toMatch(/\bcontrols\b/);
    expect(code).toContain("prefers-reduced-motion: reduce");
    const page = stripComments(read(`${PUBLIC_DIR}/pages/home.tsx`));
    expect(page).not.toContain("<SectionVideo");
    expect(page).not.toContain("homepage.whoWeDoVideo");
    expect(page).not.toContain("/lsh/video/");
  });
});

describe("pharmacy responsibilities block and footer legal block (2026-09-13)", () => {
  it("keeps the complaints-and-recalls wording on record and off the page", () => {
    const content = stripComments(read("src/lib/public-site/content/pharmacy.ts"));
    expect(content).toContain('title: "Complaints and recalls"');
    const page = stripComments(read(`${PUBLIC_DIR}/pages/pharmacy.tsx`));
    expect(page).not.toContain(".responsibilities");
    expect(pages()).not.toContain("Complaints and recalls");
  });

  it("carries the legal notice and the investor disclosure under one red header in the footer", () => {
    const footer = layout().slice(layout().indexOf("<footer"));
    expect(footer).toContain("{brand.legalHeading}");
    expect(footer).toContain("{brand.legalNotice}");
    expect(footer).toContain("{brand.investorNotice}");
    // Once: the bottom bar no longer repeats the notice beside the copyright.
    expect((footer.match(/brand\.legalNotice/g) ?? []).length).toBe(1);
    expect(footer.indexOf("{brand.legalHeading}")).toBeLessThan(footer.indexOf("Operating brands"));
    // The disclosure is the standard one and promises nothing.
    const brand = stripComments(read("src/lib/public-site/content/brand.ts"));
    expect(brand).toContain("Nothing on this site is an offer to sell");
    expect(brand).toContain("undertakes no obligation to update them except as required by law");
    expect(brand).not.toMatch(/guarantee(d|s)? (return|growth|performance)/i);
  });
});
