import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CountUp, Reveal, ScrollBeam, Stagger, StaggerItem } from "@/components/public-site/motion";
import { DevelopmentDiagram } from "@/components/public-site/development-diagram";
import { PhotoDepth } from "@/components/public-site/photo-depth";
import { NewsItemView, ResourceView } from "@/components/public-site/pages/news";
import { investorRelations } from "@/lib/public-site/content/investors";
import type { PublicNewsItemDto, PublicResourceDto } from "@/server/public-web/contracts";

// Test-only fixtures, never approved records or static content fallbacks.
const article: PublicNewsItemDto = {
  slug: "test-only-news",
  title: "Test-only announcement",
  summary: "An article fixture, not a company announcement.",
  date: "2026-12-01",
  body: ["First fixture paragraph.", "<script>not executable</script>"],
  source: { label: "Fixture source", href: "https://example.com/source" },
  related: [{ label: "Fixture related destination", route: "/about-us/" }],
};
const resource: PublicResourceDto = {
  slug: "test-only-resource",
  title: "Test-only resource",
  summary: "A resource fixture, not a published guide.",
  body: ["Resource fixture body.", "<script>not executable</script>"],
  author: "Fixture author",
  reviewer: "Fixture reviewer",
  published: "2026-11-01",
  reviewed: "2026-12-01",
  action: "contact_directory",
};

describe("Enterprise motion and article SSR", () => {
  it("renders fully visible semantic list content before JavaScript", () => {
    const markup = renderToStaticMarkup(
      <Reveal as="section">
        <h2>Always readable</h2>
        <Stagger as="ul">
          <StaggerItem as="li">First item</StaggerItem>
          <StaggerItem as="li">Second item</StaggerItem>
        </Stagger>
      </Reveal>,
    );
    expect(markup).toContain("Always readable");
    expect(markup).toContain("First item");
    expect(markup).toContain("Second item");
    expect(markup).toContain('data-public-motion="reveal"');
    expect(markup).toContain('data-public-motion="stagger"');
    expect(markup.match(/data-public-motion="item"/g)).toHaveLength(2);
    expect(markup).not.toMatch(/opacity:0(?:[;"\s])|visibility:hidden|filter:blur/);
    expect(markup).toMatch(/<section[\s\S]*<ul[\s\S]*<li/);
  });

  it("differentiates graphic choreography while disabling CSS motion before reduced-motion hydration", () => {
    const motion = readFileSync(resolve("src/components/public-site/motion.tsx"), "utf8");
    const css = readFileSync(resolve("src/styles/globals.css"), "utf8");
    expect(motion).toContain("hidden: { y: 16 }");
    expect(motion).toMatch(/standard: \{ duration: 0\.42, item: 0\.36, stagger: 0\.06 \}/);
    expect(motion).toMatch(/graphic: \{ duration: 0\.7, item: 0\.6, stagger: 0\.12 \}/);
    expect(motion).toContain("PACES[pace].stagger");
    expect(motion).toContain("Math.min(delay, 0.18)");
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*animation: none !important/,
    );
    expect(css).toMatch(/\[data-public-motion\]\s*\{\s*transform: none !important/);
  });

  it.each(["25+", "50,000+", "1M+", "1 million+", "Unavailable"])(
    "keeps the exact %s figure accessible and visually complete in server HTML",
    (value) => {
      const markup = renderToStaticMarkup(<CountUp value={value} suffixClassName="unit" />);
      expect(markup).toContain(`data-counter-value="${value}"`);
      expect(markup).toContain(`class="sr-only">${value}</span>`);
      expect(markup).toMatch(/data-counter-visual[^>]*aria-hidden="true"/);
      const visible = markup.split(/data-counter-visual[^>]*>/)[1]?.split("</span></span>")[0];
      expect(visible?.replace(/<[^>]*>/g, "")).toBe(value);
      expect(markup).not.toMatch(/aria-live|opacity:0|visibility:hidden/);
    },
  );

  it("renders a complete decorative rail and readable technology labels without JavaScript", () => {
    const markup = renderToStaticMarkup(
      <DevelopmentDiagram steps={investorRelations.growth.technology.steps} />,
    );
    expect(markup).toContain("data-development-sequence");
    expect(markup.match(/data-sequence-connector/g)).toHaveLength(2);
    expect(markup).toContain("scaleX(1)");
    for (const step of investorRelations.growth.technology.steps)
      expect(markup).toContain(step.title);
    expect(markup).not.toMatch(/opacity:0|visibility:hidden/);
  });

  it("renders photo depth and reading beams as static decoration on the server", () => {
    const markup = renderToStaticMarkup(
      <>
        <PhotoDepth>
          <span>Decorative photo</span>
        </PhotoDepth>
        <ScrollBeam>
          <p>Readable dated milestone</p>
        </ScrollBeam>
      </>,
    );
    expect(markup).toMatch(/aria-hidden="true"[^>]*data-photo-depth/);
    expect(markup).toContain("Readable dated milestone");
    expect(markup).not.toMatch(/opacity:0|scaleY\(0\)|translateY\(-32px\)/);
  });

  it("renders a news DTO with one h1, its original date, safe body and back navigation", () => {
    const markup = renderToStaticMarkup(<NewsItemView item={article} />);
    expect(markup.match(/<h1\b/g)).toHaveLength(1);
    expect(markup).toContain(article.title);
    expect(markup).toContain("December 1, 2026");
    expect(markup).toContain("First fixture paragraph.");
    expect(markup).toContain("&lt;script&gt;not executable&lt;/script&gt;");
    expect(markup).not.toContain("<script>not executable</script>");
    expect(markup).toMatch(/href="\/news\/?"/);
    expect(markup).toContain("Fixture related destination");
    expect(markup).toMatch(/href="\/about-us\/?"/);
  });

  it("renders a resource DTO with reviewer and distinct publication/review dates", () => {
    const markup = renderToStaticMarkup(<ResourceView item={resource} />);
    expect(markup.match(/<h1\b/g)).toHaveLength(1);
    expect(markup).toContain(resource.title);
    expect(markup).toContain(resource.author);
    expect(markup).toContain(resource.reviewer);
    expect(markup).toContain("November 1, 2026");
    expect(markup).toContain("December 1, 2026");
    expect(markup).toContain("&lt;script&gt;not executable&lt;/script&gt;");
    expect(markup).toMatch(/href="\/news\/?"/);
  });
});
