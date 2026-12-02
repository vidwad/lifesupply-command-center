import Image from "next/image";
import { ArrowRight, ChevronDown, ExternalLink } from "lucide-react";

import { ActionLink } from "@/components/public-site/action-link";
import { Container, Eyebrow, SectionHeading } from "@/components/public-site/lifesupply-primitives";
import { Reveal, ScrollBeam, Stagger, StaggerItem } from "@/components/public-site/motion";
import { orderedMilestones } from "@/lib/public-site/content/about";
import { getGraphic } from "@/lib/public-site/graphics";
import { getLegacyBand } from "@/lib/public-site/legacy-bands";
import { LIFE_SUPPLY_CONTENT } from "@/lib/public-site/lifesupply-content";
import { METABOLIC_ROUTES, PHARMACY_ROUTES } from "@/lib/public-site/routes";

/** Corporate footprint and dated records belong to About, not the Home introduction. */
export function FootprintAndMilestones() {
  const { about } = LIFE_SUPPLY_CONTENT;
  const footprintGraphic = getGraphic("facade");
  return (
    <section className="lsh-section">
      <Container className="grid gap-10 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16">
        <div className="min-w-0 lg:sticky lg:top-28 lg:self-start">
          <Reveal>
            <SectionHeading eyebrow={about.footprint.eyebrow} title={about.footprint.title} />
          </Reveal>
          <Stagger as="dl" className="mt-7 grid gap-6">
            {about.footprint.regions.map((region) => (
              <StaggerItem key={region.name} className="border-t border-[var(--lsh-rule)] pt-5">
                <dt className="text-lg font-medium leading-7">{region.name}</dt>
                <dd className="mt-2 text-base leading-7 text-[var(--lsh-muted)]">{region.text}</dd>
              </StaggerItem>
            ))}
          </Stagger>
          <Reveal className="mt-7">
            <figure className="overflow-hidden border-t-2 border-[var(--lsh-brand-red)]">
              <Image
                src={footprintGraphic.src}
                alt={footprintGraphic.alt}
                width={footprintGraphic.width}
                height={footprintGraphic.height}
                sizes="(min-width: 1024px) 480px, 100vw"
                className="h-auto w-full"
              />
            </figure>
          </Reveal>
        </div>
        <div className="min-w-0">
          <Reveal>
            <SectionHeading
              eyebrow={about.milestones.eyebrow}
              title={about.milestones.title}
              description={about.milestones.note}
            />
          </Reveal>
          <ScrollBeam className="ml-3 mt-8">
            <Stagger as="ol" pace="graphic" className="grid gap-0 pl-8 sm:pl-10">
              {orderedMilestones().map((item, index) => (
                <StaggerItem
                  key={`${item.date}-${item.text}`}
                  as="li"
                  pace="graphic"
                  className="relative grid gap-2 border-b border-[var(--lsh-rule)] py-6 first:pt-0 last:border-b-0 sm:grid-cols-[7rem_1fr] sm:gap-5"
                >
                  <span
                    aria-hidden="true"
                    className={`lsh-timeline-node absolute -left-[2.65rem] flex h-6 w-6 items-center justify-center rounded-full border border-[var(--lsh-brand-red)] bg-[var(--lsh-paper)] sm:-left-[3.15rem] ${index === 0 ? "top-1" : "top-7"}`}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-[var(--lsh-brand-red)]" />
                  </span>
                  <p className="text-sm font-medium leading-6 text-[var(--lsh-brand-red)]">
                    {item.date}
                  </p>
                  <div>
                    <p className="text-base leading-7">{item.text}</p>
                    <p className="mt-2 text-sm leading-6 text-[var(--lsh-muted)]">
                      {item.href ? (
                        <a
                          href={item.href}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex min-h-11 items-center gap-2 underline decoration-[var(--lsh-rule-strong)] underline-offset-4 transition-colors duration-200 hover:text-[var(--lsh-brand-red)] motion-reduce:transition-none"
                        >
                          {item.source} <ExternalLink size={14} aria-hidden="true" />
                        </a>
                      ) : (
                        item.source
                      )}
                    </p>
                    {item.sortKey === "2025-12-31" ? (
                      <div className="mt-2">
                        <ActionLink action="investor_materials" variant="text">
                          {about.milestones.reportCta}
                        </ActionLink>
                        <p className="mt-2 text-sm leading-6 text-[var(--lsh-muted)]">
                          {about.milestones.emailNote}
                        </p>
                      </div>
                    ) : null}
                  </div>
                </StaggerItem>
              ))}
            </Stagger>
          </ScrollBeam>
        </div>
      </Container>
    </section>
  );
}

/** Original registered warehouse photograph; static rather than scroll-driven. */
export function OperatingBaseBand() {
  const { about } = LIFE_SUPPLY_CONTENT;
  const image = getLegacyBand("warehouse");
  return (
    <section
      data-band="warehouse"
      className="lsh-section relative overflow-hidden bg-[var(--lsh-ink)] text-white"
    >
      <div aria-hidden="true" className="absolute inset-x-0 top-[-30%] h-[160%]">
        <Image
          src={image.src}
          alt=""
          fill
          sizes="100vw"
          className="object-cover"
          draggable={false}
        />
      </div>
      <div
        aria-hidden="true"
        className="absolute inset-0 [background-image:linear-gradient(100deg,rgba(20,20,20,0.9)_0%,rgba(20,20,20,0.85)_60%,rgba(222,0,0,0.85)_100%)]"
      />
      <Container className="relative">
        <Reveal className="max-w-3xl">
          <Eyebrow tone="onDark">{about.bands.warehouse.eyebrow}</Eyebrow>
          <p className="mt-4 text-2xl leading-8 sm:text-3xl sm:leading-10">
            {about.bands.warehouse.statement}
          </p>
        </Reveal>
      </Container>
    </section>
  );
}

/** Retained subordinate growth treatment, using the original registered image. */
export function GrowthDirection() {
  const { about } = LIFE_SUPPLY_CONTENT;
  const graphic = getGraphic("boardroom");
  return (
    <section className="lsh-section bg-[var(--lsh-charcoal)] text-white">
      <Container className="grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
        <Reveal>
          <Image
            src={graphic.src}
            alt={graphic.alt}
            width={graphic.width}
            height={graphic.height}
            sizes="(min-width: 1024px) 600px, 100vw"
            className="h-auto w-full"
          />
        </Reveal>
        <Reveal>
          <SectionHeading
            tone="onDark"
            eyebrow={about.direction.eyebrow}
            title={about.direction.title}
            description={about.direction.lead}
          />
          {about.direction.paragraphs.map((paragraph) => (
            <p key={paragraph} className="mt-4 text-base leading-7 text-white/85">
              {paragraph}
            </p>
          ))}
          <ActionLink action="growth_strategy" className="mt-6">
            Explore our growth strategy
          </ActionLink>
        </Reveal>
      </Container>
    </section>
  );
}

const DEVELOPING_ROUTES = {
  metabolic: METABOLIC_ROUTES.hub,
  pharmacy: PHARMACY_ROUTES.hub,
} as const;

/** Retained subordinate development view; status is visible before disclosure. */
export function DevelopingOpportunities() {
  const { about } = LIFE_SUPPLY_CONTENT;
  return (
    <section className="lsh-section">
      <Container className="grid gap-10 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16">
        <Reveal>
          <SectionHeading
            eyebrow={about.developing.eyebrow}
            title={about.developing.title}
            description={about.developing.lead}
          />
          <p className="mt-5 border-l-2 border-[var(--lsh-brand-red)] pl-4 text-sm leading-6 text-[var(--lsh-muted)]">
            {about.developing.note}
          </p>
        </Reveal>
        <div>
          <p className="text-sm leading-6 text-[var(--lsh-muted)]">{about.developing.intro}</p>
          <Stagger as="ul" className="mt-6 divide-y divide-[var(--lsh-rule)]">
            {about.developing.items.map((item) => (
              <StaggerItem key={item.key} as="li" className="py-6 first:pt-0">
                <span className="text-sm font-medium text-[var(--lsh-brand-red)]">
                  {item.status}
                </span>
                <h3 className="mt-2 text-2xl leading-8">{item.title}</h3>
                <p className="mt-3 text-base leading-7 text-[var(--lsh-muted)]">{item.text}</p>
                <details className="lsh-disclosure group mt-3">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 py-2 text-sm font-medium transition-colors duration-200 hover:text-[var(--lsh-brand-red)] motion-reduce:transition-none">
                    {about.disclosures.program}
                    <ChevronDown
                      size={16}
                      aria-hidden="true"
                      className="shrink-0 group-open:rotate-180"
                    />
                  </summary>
                  <p className="mt-2 text-sm leading-6 text-[var(--lsh-muted)]">{item.detail}</p>
                </details>
                <a
                  href={DEVELOPING_ROUTES[item.key]}
                  aria-label={item.title}
                  className="lsh-action mt-3 inline-flex min-h-11 items-center gap-2 text-sm text-[var(--lsh-brand-red)] underline decoration-[var(--lsh-rule-strong)] underline-offset-4 transition-colors duration-200 hover:decoration-[var(--lsh-brand-red)] motion-reduce:transition-none"
                >
                  {item.cta} <ArrowRight size={16} aria-hidden="true" />
                </a>
              </StaggerItem>
            ))}
          </Stagger>
        </div>
      </Container>
    </section>
  );
}
