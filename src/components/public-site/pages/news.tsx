import Link from "next/link";
import { ArrowLeft, ArrowRight, ExternalLink } from "lucide-react";

import { ActionLink } from "@/components/public-site/action-link";
import { LifeSupplyLayout } from "@/components/public-site/lifesupply-layout";
import {
  Container,
  PrimaryAction,
  PublicHero,
  SectionHeading,
} from "@/components/public-site/lifesupply-primitives";
import { Reveal, Stagger, StaggerItem } from "@/components/public-site/motion";
import { GraphicBackdrop } from "@/components/public-site/graphic-backdrop";
import { ACTIONS, type ActionKey } from "@/lib/public-site/actions";
import { news } from "@/lib/public-site/content/news";
import type { Published } from "@/lib/public-site/published";
import { LIFE_SUPPLY_ROUTES, newsItemRoute, resourceRoute } from "@/lib/public-site/routes";
import type { PublicNewsItemDto, PublicResourceDto } from "@/server/public-web/contracts";

/**
 * A governed section is shown when it has records, and when it could not be
 * reached, where it says so. A section that fetched cleanly and returned
 * nothing is left out entirely rather than announcing that it is empty
 * (website improvement program, 2026-09-09).
 */
function isEmpty<T>(published: { ok: true; data: T[] } | { ok: false }): boolean {
  return published.ok && published.data.length === 0;
}

/** A section that says plainly when it is unreachable rather than filling itself. */
function Note({ text, tone = "empty" }: { text: string; tone?: "empty" | "unavailable" }) {
  return (
    <p
      className={`max-w-2xl border-l-2 py-1 pl-5 text-base leading-7 text-[var(--lsh-muted)] ${
        tone === "unavailable" ? "border-[var(--lsh-brand-red)]" : "border-[var(--lsh-rule-strong)]"
      }`}
      role={tone === "unavailable" ? "status" : undefined}
    >
      {text}
    </p>
  );
}

/** Format an ISO calendar date for display without a timezone shift. */
export function displayDate(iso: string) {
  const parts = iso.split("-").map(Number);
  const year = parts[0] ?? 1970;
  const month = parts[1] ?? 1;
  const day = parts[2] ?? 1;
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-CA", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

/**
 * `/news/` — Company News: governed current announcements, the static
 * historical archive, and governed resources.
 *
 * Renamed from News & resources on 2026-09-13 (product owner). The "New
 * here?" company introduction came off, and the investor documents
 * directory moved to the investor page's materials section; this page keeps
 * one line pointing there. A clean editorial list: four historical releases
 * need no image cards, filters, or pagination.
 */
export function NewsPage({
  current,
  resources,
}: {
  current: Published<PublicNewsItemDto[]>;
  resources: Published<PublicResourceDto[]>;
}) {
  const { hero, sections, historical, materials } = news;
  return (
    <LifeSupplyLayout>
      <PublicHero
        media={<GraphicBackdrop graphic="newsDesk" position="75% 50%" />}
        eyebrow={hero.eyebrow}
        title={hero.title}
        description={hero.description}
      />

      {isEmpty(current) ? null : (
        <section className="lsh-section">
          <Container className="grid gap-7 lg:grid-cols-[0.7fr_1.7fr] lg:gap-16">
            <Reveal>
              <SectionHeading eyebrow="" title={sections.current.title} />
            </Reveal>
            {!current.ok ? (
              <Reveal>
                <Note text={sections.current.unavailable} tone="unavailable" />
              </Reveal>
            ) : (
              <Stagger
                as="ul"
                className="min-w-0 divide-y divide-[var(--lsh-rule)] border-y border-[var(--lsh-rule-strong)]"
              >
                {current.data.map((item) => (
                  <StaggerItem key={item.slug} as="li">
                    <Link
                      href={newsItemRoute(item.slug)}
                      className="group grid min-w-0 gap-3 px-3 py-6 transition-colors duration-150 hover:bg-[var(--lsh-warm)] motion-reduce:transition-none sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-6"
                    >
                      <div className="text-sm leading-6">
                        <time dateTime={item.date} className="text-[var(--lsh-brand-red)]">
                          {displayDate(item.date)}
                        </time>
                        {item.source ? (
                          <p className="mt-1 text-[var(--lsh-muted)]">{item.source.label}</p>
                        ) : null}
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-2xl leading-8 text-[var(--lsh-charcoal)] transition-colors duration-150 group-hover:text-[var(--lsh-brand-red)] motion-reduce:transition-none">
                          {item.title}
                        </h3>
                        <p className="mt-3 text-base leading-7 text-[var(--lsh-muted)]">
                          {item.summary}
                        </p>
                        <span className="mt-4 inline-flex items-center gap-2 text-sm font-medium text-[var(--lsh-brand-red)]">
                          Read announcement <ArrowRight size={16} aria-hidden="true" />
                        </span>
                      </div>
                    </Link>
                  </StaggerItem>
                ))}
              </Stagger>
            )}
          </Container>
        </section>
      )}

      <section className="lsh-section border-y border-[var(--lsh-rule)] bg-[var(--lsh-warm)]">
        <Container className="grid gap-8 lg:grid-cols-[0.7fr_1.7fr] lg:gap-16">
          <Reveal>
            <SectionHeading
              eyebrow=""
              title={sections.historical.title}
              description={sections.historical.note}
            />
            <p className="mt-5 text-sm leading-6 text-[var(--lsh-muted)]">
              Source links open in a new tab.
            </p>
          </Reveal>
          <Stagger
            as="ul"
            className="min-w-0 divide-y divide-[var(--lsh-rule)] border-y border-[var(--lsh-rule-strong)]"
          >
            {historical.map((item) => (
              <StaggerItem key={item.href} as="li">
                <a
                  href={item.href}
                  target="_blank"
                  rel="noreferrer"
                  className="group grid min-w-0 gap-3 px-3 py-6 transition-colors duration-150 hover:bg-[var(--lsh-paper)] motion-reduce:transition-none sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-6"
                >
                  <p className="text-sm leading-6 text-[var(--lsh-brand-red)]">{item.date}</p>
                  <div className="min-w-0">
                    <h3 className="text-xl leading-7 text-[var(--lsh-charcoal)] transition-colors duration-150 group-hover:text-[var(--lsh-brand-red)] motion-reduce:transition-none sm:text-2xl sm:leading-8">
                      {item.title}
                    </h3>
                    <span className="mt-3 inline-flex items-center gap-2 text-sm leading-6 text-[var(--lsh-muted)]">
                      {item.source}
                      <ExternalLink size={16} aria-hidden="true" />
                      <span className="sr-only">(opens in a new tab)</span>
                    </span>
                  </div>
                </a>
              </StaggerItem>
            ))}
          </Stagger>
        </Container>
      </section>

      {isEmpty(resources) ? null : (
        <section className="lsh-section">
          <Container className="grid gap-7 lg:grid-cols-[0.7fr_1.7fr] lg:gap-16">
            <Reveal>
              <SectionHeading eyebrow="" title={sections.resources.title} />
            </Reveal>
            {!resources.ok ? (
              <Reveal>
                <Note text={sections.resources.unavailable} tone="unavailable" />
              </Reveal>
            ) : (
              <Stagger as="ul" className="grid min-w-0 gap-x-8 gap-y-6 md:grid-cols-2">
                {resources.data.map((item) => (
                  <StaggerItem key={item.slug} as="li">
                    <Link
                      href={resourceRoute(item.slug)}
                      className="group flex h-full min-w-0 flex-col border-t border-[var(--lsh-rule-strong)] py-5"
                    >
                      <p className="text-sm leading-6 text-[var(--lsh-brand-red)]">
                        Reviewed <time dateTime={item.reviewed}>{displayDate(item.reviewed)}</time>
                      </p>
                      <h3 className="mt-3 text-xl leading-7 text-[var(--lsh-charcoal)] transition-colors duration-150 group-hover:text-[var(--lsh-brand-red)] motion-reduce:transition-none">
                        {item.title}
                      </h3>
                      <p className="mt-3 text-base leading-7 text-[var(--lsh-muted)]">
                        {item.summary}
                      </p>
                      <span className="mt-auto inline-flex items-center gap-2 pt-4 text-sm font-medium text-[var(--lsh-brand-red)]">
                        Read resource <ArrowRight size={16} aria-hidden="true" />
                      </span>
                    </Link>
                  </StaggerItem>
                ))}
              </Stagger>
            )}
          </Container>
        </section>
      )}

      {/* Keep investor materials on their owning page; offer real inquiry channels. */}
      <section className="border-t border-[var(--lsh-rule)] py-8 lg:py-10">
        <Container>
          <Reveal className="grid gap-6 lg:grid-cols-[1.2fr_1fr] lg:items-center lg:gap-12">
            <p className="max-w-2xl text-sm leading-6 text-[var(--lsh-muted)]">{materials.text}</p>
            <div className="lg:justify-self-end">
              <div className="flex flex-wrap gap-3">
                <ActionLink action={materials.action as ActionKey} variant="onLight" />
                <ActionLink action="general_inquiry" variant="text" />
              </div>
              <p className="mt-3 max-w-md text-sm leading-6 text-[var(--lsh-muted)]">
                General inquiry opens your email application; it does not submit an inquiry on this
                site.
              </p>
            </div>
          </Reveal>
        </Container>
      </section>
    </LifeSupplyLayout>
  );
}

/** Rendered when a governed page cannot be fetched: the section fails closed, never blank. */
export function PublishedUnavailablePage() {
  const copy = news.itemUnavailable;
  return (
    <LifeSupplyLayout>
      <PublicHero
        media={<GraphicBackdrop graphic="newsDesk" position="75% 50%" />}
        eyebrow={copy.eyebrow}
        title={copy.title}
        description={copy.text}
      />
      <section className="lsh-section">
        <Container>
          <Reveal className="grid gap-7 lg:grid-cols-[1.2fr_1fr] lg:items-center lg:gap-16">
            <SectionHeading eyebrow="" title="Browse the archive or get in touch." />
            <div>
              <div className="flex flex-wrap gap-3">
                <PrimaryAction href={LIFE_SUPPLY_ROUTES.news}>Back to news</PrimaryAction>
                <ActionLink action="general_inquiry" variant="onLight" />
              </div>
              <p className="mt-4 max-w-md text-sm leading-6 text-[var(--lsh-muted)]">
                General inquiry opens your email application; it does not submit an inquiry on this
                site.
              </p>
            </div>
          </Reveal>
        </Container>
      </section>
    </LifeSupplyLayout>
  );
}

/** `/news/[slug]/` — a dated announcement from the published read model. */
export function NewsItemView({ item }: { item: PublicNewsItemDto }) {
  // Preserve governed destinations; this refresh changes presentation only.
  const related = item.related;

  return (
    <LifeSupplyLayout>
      <PublicHero
        media={<GraphicBackdrop graphic="newsDesk" position="75% 50%" />}
        eyebrow="Company news"
        title={item.title}
        description={item.summary}
      />

      <section className="lsh-section">
        <Container>
          <div className="mx-auto max-w-[42rem]">
            <div className="mb-8 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-[var(--lsh-rule)] pb-5">
              <Link
                href={LIFE_SUPPLY_ROUTES.news}
                className="lsh-action group inline-flex items-center gap-2 text-sm text-[var(--lsh-brand-red)] transition-colors duration-150 hover:text-[var(--lsh-red-hover)] motion-reduce:transition-none"
              >
                <ArrowLeft
                  size={16}
                  aria-hidden="true"
                  className="transition-transform duration-150 group-hover:-translate-x-1 motion-reduce:transform-none motion-reduce:transition-none"
                />
                Back to company news
              </Link>
              <p className="text-sm leading-6 text-[var(--lsh-muted)]">
                Published{" "}
                <time dateTime={item.date} className="font-medium text-[var(--lsh-charcoal)]">
                  {displayDate(item.date)}
                </time>
              </p>
            </div>

            <Reveal as="article" className="text-[var(--lsh-charcoal)]">
              <div className="grid gap-6 break-words text-base leading-7 sm:text-lg sm:leading-8">
                {item.body.map((paragraph, index) => (
                  <p key={`${item.slug}-${index}`}>{paragraph}</p>
                ))}
              </div>
              {item.source ? (
                <footer className="mt-10 border-t border-[var(--lsh-rule)] pt-5 text-sm leading-6 text-[var(--lsh-muted)]">
                  <p>Source</p>
                  <a
                    href={item.source.href}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 inline-flex min-h-11 max-w-full items-center gap-2 font-medium text-[var(--lsh-charcoal)] underline decoration-[var(--lsh-rule-strong)] underline-offset-4 transition-colors duration-150 hover:text-[var(--lsh-brand-red)] motion-reduce:transition-none"
                  >
                    <span className="min-w-0 break-words">{item.source.label}</span>
                    <ExternalLink size={16} aria-hidden="true" className="shrink-0" />
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                </footer>
              ) : null}
            </Reveal>

            {related.length > 0 ? (
              <section
                aria-label="Related information"
                className="mt-10 border-t border-[var(--lsh-rule)] pt-8"
              >
                <Reveal>
                  <SectionHeading eyebrow="" title="Related information" />
                </Reveal>
                <Stagger as="ul" className="mt-5 divide-y divide-[var(--lsh-rule)]">
                  {related.map((entry) => (
                    <StaggerItem key={`${entry.route}-${entry.label}`} as="li">
                      <Link
                        href={entry.route}
                        className="lsh-action group flex items-center justify-between gap-5 py-4 text-base leading-7 text-[var(--lsh-charcoal)] transition-colors duration-150 hover:text-[var(--lsh-brand-red)] motion-reduce:transition-none"
                      >
                        <span className="min-w-0 break-words">{entry.label}</span>
                        <ArrowRight
                          size={18}
                          aria-hidden="true"
                          className="shrink-0 transition-transform duration-150 group-hover:translate-x-1 motion-reduce:transform-none motion-reduce:transition-none"
                        />
                      </Link>
                    </StaggerItem>
                  ))}
                </Stagger>
              </section>
            ) : null}
          </div>
        </Container>
      </section>

      <section className="lsh-section border-t border-[var(--lsh-rule)] bg-[var(--lsh-warm)]">
        <Container>
          <Reveal className="grid gap-6 lg:grid-cols-[1fr_auto] lg:items-center lg:gap-10">
            <SectionHeading eyebrow="" title="Questions about this announcement?" />
            <div>
              <div className="flex flex-wrap gap-3">
                <PrimaryAction href={LIFE_SUPPLY_ROUTES.news}>All news</PrimaryAction>
                <ActionLink action="general_inquiry" variant="onLight" />
              </div>
              <p className="mt-3 max-w-md text-sm leading-6 text-[var(--lsh-muted)]">
                General inquiry opens your email application; nothing is submitted on this site.
              </p>
            </div>
          </Reveal>
        </Container>
      </section>
    </LifeSupplyLayout>
  );
}

/** `/resources/[slug]/` — practical guidance with its author, reviewer, and dates. */
export function ResourceView({ item }: { item: PublicResourceDto }) {
  // The action key is authored in the Command Center; an unknown key falls back to the general channel.
  const action: ActionKey = Object.prototype.hasOwnProperty.call(ACTIONS, item.action)
    ? (item.action as ActionKey)
    : "general_inquiry";
  const destination = ACTIONS[action].destination;
  return (
    <LifeSupplyLayout>
      <PublicHero
        media={<GraphicBackdrop graphic="newsDesk" position="75% 50%" />}
        eyebrow="Resource"
        title={item.title}
        description={item.summary}
      />
      <section className="lsh-section">
        <Container>
          <nav
            aria-label="Resource navigation"
            className="mb-8 border-b border-[var(--lsh-rule)] pb-5"
          >
            <Link
              href={LIFE_SUPPLY_ROUTES.news}
              className="lsh-action group inline-flex items-center gap-2 text-sm text-[var(--lsh-muted)] transition-colors duration-150 hover:text-[var(--lsh-brand-red)] motion-reduce:transition-none"
            >
              <ArrowLeft
                size={16}
                aria-hidden="true"
                className="transition-transform duration-150 group-hover:-translate-x-1 motion-reduce:transform-none motion-reduce:transition-none"
              />
              Back to news and resources
            </Link>
          </nav>
          <div className="grid gap-8 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-16">
            <aside aria-labelledby="resource-details-title" className="min-w-0">
              <Reveal className="border-l-2 border-[var(--lsh-brand-red)] pl-5">
                <h2 id="resource-details-title" className="text-lg leading-7">
                  Publication details
                </h2>
                <dl className="mt-5 grid gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-1">
                  <div>
                    <dt className="text-sm leading-6 text-[var(--lsh-muted)]">Author</dt>
                    <dd className="mt-1 break-words text-base leading-7">{item.author}</dd>
                  </div>
                  <div>
                    <dt className="text-sm leading-6 text-[var(--lsh-muted)]">Reviewer</dt>
                    <dd className="mt-1 break-words text-base leading-7">{item.reviewer}</dd>
                  </div>
                  <div>
                    <dt className="text-sm leading-6 text-[var(--lsh-muted)]">Published</dt>
                    <dd className="mt-1 text-base leading-7">
                      <time dateTime={item.published}>{displayDate(item.published)}</time>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-sm leading-6 text-[var(--lsh-muted)]">Reviewed</dt>
                    <dd className="mt-1 text-base leading-7">
                      <time dateTime={item.reviewed}>{displayDate(item.reviewed)}</time>
                    </dd>
                  </div>
                </dl>
              </Reveal>
            </aside>
            <article aria-label={item.title} className="min-w-0 max-w-[68ch]">
              <Reveal className="grid gap-6 break-words text-base leading-8 text-[var(--lsh-charcoal)] sm:text-lg">
                {item.body.map((paragraph) => (
                  <p key={paragraph}>{paragraph}</p>
                ))}
              </Reveal>
              <Reveal className="mt-10 border-t border-[var(--lsh-rule)] pt-8">
                <SectionHeading eyebrow="" title="Continue from here" />
                <div className="mt-5 flex flex-wrap gap-3">
                  <ActionLink action={action} />
                  <ActionLink action="news_resources" variant="text">
                    All resources
                  </ActionLink>
                </div>
                {destination.kind === "mailto" ? (
                  <p className="mt-4 text-sm leading-6 text-[var(--lsh-muted)]">
                    Opens your email application; no inquiry is submitted on this website.
                  </p>
                ) : destination.kind === "external" ? (
                  <p className="mt-4 text-sm leading-6 text-[var(--lsh-muted)]">
                    Opens the linked website in a new tab.
                  </p>
                ) : null}
              </Reveal>
            </article>
          </div>
        </Container>
      </section>
    </LifeSupplyLayout>
  );
}
