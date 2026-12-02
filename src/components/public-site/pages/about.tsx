import { ChevronDown, ExternalLink } from "lucide-react";
import Image from "next/image";

import { ActionLink } from "@/components/public-site/action-link";
import { GraphicBackdrop } from "@/components/public-site/graphic-backdrop";
import { LifeSupplyLayout } from "@/components/public-site/lifesupply-layout";
import {
  Container,
  Eyebrow,
  PublicHero,
  SectionHeading,
} from "@/components/public-site/lifesupply-primitives";
import { CountUp, Reveal, Stagger, StaggerItem } from "@/components/public-site/motion";
import { PhotoDepth } from "@/components/public-site/photo-depth";
import { FootprintAndMilestones } from "@/components/public-site/pages/about-sections";
import {
  LeadershipAndGovernance,
  ProfileDialogs,
} from "@/components/public-site/pages/team-sections";
import { VideoEmbed } from "@/components/public-site/video-embed";
import { getLegacyBand } from "@/lib/public-site/legacy-bands";
import { LIFE_SUPPLY_CONTENT } from "@/lib/public-site/lifesupply-content";
import { METABOLIC_ROUTES, PHARMACY_ROUTES } from "@/lib/public-site/routes";
import { ABOUT_VIDEO, youtubeWatchUrl } from "@/lib/public-site/video";

const PRIORITY_ROUTES = {
  metabolic: METABOLIC_ROUTES.hub,
  pharmacy: PHARMACY_ROUTES.hub,
} as const;

/** About owns the corporate story, dated milestones and legacy profile targets. */
export function AboutPage() {
  const { about } = LIFE_SUPPLY_CONTENT;
  const foundationImage = getLegacyBand("desk");

  return (
    <LifeSupplyLayout>
      <PublicHero
        eyebrow={about.hero.eyebrow}
        title={about.hero.title}
        description={about.heroParagraphs}
        actions={
          <>
            <ActionLink action="explore_businesses">Explore our businesses</ActionLink>
            <ActionLink action="growth_strategy" variant="onDark">
              View our growth strategy
            </ActionLink>
          </>
        }
        media={<GraphicBackdrop graphic="aboutMedtech" position="62% 50%" />}
      />

      <section className="lsh-section">
        <Container className="grid gap-10 lg:grid-cols-[1.1fr_0.9fr] lg:gap-16">
          <Reveal className="min-w-0">
            <SectionHeading
              eyebrow={about.video.eyebrow}
              title={about.video.title}
              description={about.video.intro}
            />
            <VideoEmbed video={ABOUT_VIDEO} playLabel={about.video.playLabel} className="mt-6" />
            <div className="mt-4 flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
              <p className="max-w-sm text-sm leading-6 text-[var(--lsh-muted)]">
                {about.video.description}
              </p>
              <a
                href={youtubeWatchUrl(ABOUT_VIDEO)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-11 items-center gap-2 text-sm text-[var(--lsh-brand-red)] underline decoration-[var(--lsh-rule-strong)] underline-offset-4 transition-colors duration-200 hover:decoration-[var(--lsh-brand-red)] motion-reduce:transition-none"
              >
                {about.video.watchLabel} <ExternalLink size={16} aria-hidden="true" />
              </a>
            </div>
          </Reveal>
          <div className="border-t-2 border-[var(--lsh-brand-red)] pt-6">
            <Reveal>
              <SectionHeading eyebrow={about.purpose.eyebrow} title={about.purpose.title} />
            </Reveal>
            <Stagger className="mt-7 divide-y divide-[var(--lsh-rule)]">
              <StaggerItem className="pb-6">
                <h3 className="text-lg leading-7">{about.labels.mission}</h3>
                <p className="mt-3 text-base leading-7 text-[var(--lsh-muted)]">{about.mission}</p>
              </StaggerItem>
              <StaggerItem className="pt-6">
                <h3 className="text-lg leading-7">{about.labels.vision}</h3>
                <p className="mt-3 text-base leading-7 text-[var(--lsh-muted)]">{about.vision}</p>
              </StaggerItem>
            </Stagger>
          </div>
        </Container>
      </section>

      {/* Original photography with bounded decorative depth; approved proof stays readable. */}
      <section
        data-band="desk"
        className="lsh-section relative overflow-hidden bg-[var(--lsh-ink)] text-white"
      >
        <PhotoDepth>
          <Image
            src={foundationImage.src}
            alt=""
            fill
            sizes="100vw"
            className="object-cover"
            draggable={false}
          />
        </PhotoDepth>
        <div aria-hidden="true" className="lsh-foundation-scrim absolute inset-0" />
        <Container className="relative">
          <Reveal className="grid gap-5 lg:grid-cols-[1fr_1fr] lg:items-end lg:gap-16">
            <SectionHeading
              tone="onDark"
              eyebrow={about.foundation.eyebrow}
              title={about.foundation.title}
            />
            <p className="max-w-xl text-base leading-7 text-white/85">{about.foundation.lead}</p>
          </Reveal>
          <Stagger as="dl" pace="graphic" className="mt-9 grid gap-7 sm:grid-cols-3 sm:gap-8">
            {about.foundation.metrics.map((metric, index) => (
              <StaggerItem
                pace="graphic"
                key={metric.label}
                className="lsh-proof-item border-t border-white/35 pt-5"
              >
                <dt className="text-sm leading-6 text-white/85">{metric.label}</dt>
                <dd className="mt-3">
                  <CountUp
                    value={metric.value}
                    delay={index * 0.1}
                    className="lsh-foundation-number block"
                    suffixClassName="text-xl font-medium tracking-normal"
                  />
                  <span className="mt-2 block text-sm leading-6 text-white/85">
                    {metric.caption}
                  </span>
                </dd>
              </StaggerItem>
            ))}
          </Stagger>
          <p className="mt-7 max-w-3xl text-sm leading-6 text-white/85">
            {about.foundation.source}
          </p>
        </Container>
      </section>

      <FootprintAndMilestones />

      <section className="lsh-section border-y border-[var(--lsh-rule)] bg-[var(--lsh-warm)]">
        <Container>
          <Reveal>
            <SectionHeading eyebrow={about.operations.eyebrow} title={about.operations.title} />
          </Reveal>
          <Stagger className="mt-8 grid gap-10 lg:grid-cols-2 lg:gap-16">
            {about.operations.blocks.map((block) => (
              <StaggerItem
                key={block.key}
                as="article"
                className="flex flex-col border-t border-[var(--lsh-rule-strong)] pt-5"
              >
                <h3 className="text-2xl leading-8">{block.title}</h3>
                <p className="mt-4 text-base leading-7 text-[var(--lsh-muted)]">{block.lead}</p>
                <ul className="mt-4 grid gap-3">
                  {block.items.map((item) => (
                    <li key={item} className="lsh-bullet text-sm leading-6 text-[var(--lsh-muted)]">
                      {item}
                    </li>
                  ))}
                </ul>
                <p className="mt-5 border-t border-[var(--lsh-rule)] pt-4 text-sm leading-6 text-[var(--lsh-muted)]">
                  {block.note}
                </p>
                <ActionLink action={block.action} variant="text" className="mt-auto pt-5">
                  {block.cta}
                </ActionLink>
              </StaggerItem>
            ))}
          </Stagger>
        </Container>
      </section>

      <section className="lsh-section">
        <Container className="grid gap-10 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16">
          <div>
            <Reveal>
              <SectionHeading
                eyebrow={about.approach.eyebrow}
                title={about.approach.title}
                description={about.approach.lead}
              />
            </Reveal>
            <Stagger as="ol" className="mt-7 divide-y divide-[var(--lsh-rule)]">
              {about.approach.items.map((item, index) => (
                <StaggerItem
                  key={item.title}
                  as="li"
                  className="grid grid-cols-[2rem_1fr] gap-3 py-5 first:pt-0"
                >
                  <span
                    aria-hidden="true"
                    className="pt-1 text-sm font-medium text-[var(--lsh-brand-red)]"
                  >
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <div>
                    <h3 className="text-lg leading-7">{item.title}</h3>
                    <p className="mt-2 text-sm leading-6 text-[var(--lsh-muted)]">{item.text}</p>
                  </div>
                </StaggerItem>
              ))}
            </Stagger>
            <ActionLink action="growth_strategy" variant="text" className="mt-3">
              {about.approach.cta}
            </ActionLink>
          </div>
          <div className="min-w-0 border-t-2 border-[var(--lsh-brand-red)] pt-6">
            <Reveal>
              <Eyebrow>{about.priorities.eyebrow}</Eyebrow>
              <h3 className="mt-3 text-2xl leading-8">{about.priorities.title}</h3>
              <p className="mt-4 text-base leading-7 text-[var(--lsh-muted)]">
                {about.priorities.lead}
              </p>
              <p className="mt-4 border-l-2 border-[var(--lsh-brand-red)] pl-4 text-sm leading-6 text-[var(--lsh-muted)]">
                {about.priorities.note}
              </p>
            </Reveal>
            <Stagger as="ul" pace="editorial" className="mt-6 divide-y divide-[var(--lsh-rule)]">
              {about.priorities.items.map((item) => (
                <StaggerItem
                  pace="editorial"
                  key={item.key}
                  as="li"
                  className="lsh-development-panel py-6 first:pt-0"
                >
                  <span className="text-sm font-medium text-[var(--lsh-brand-red)]">
                    {item.status}
                  </span>
                  <h4 className="mt-2 text-xl leading-7">{item.title}</h4>
                  <p className="mt-3 text-base leading-7 text-[var(--lsh-muted)]">{item.summary}</p>
                  <details className="lsh-disclosure group mt-3">
                    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 text-sm font-medium text-[var(--lsh-charcoal)] transition-colors duration-200 hover:text-[var(--lsh-brand-red)] motion-reduce:transition-none">
                      {about.disclosures.program}
                      <ChevronDown
                        size={16}
                        aria-hidden="true"
                        className="shrink-0 group-open:rotate-180"
                      />
                    </summary>
                    <p className="mt-2 text-sm leading-6 text-[var(--lsh-muted)]">{item.detail}</p>
                  </details>
                  {item.boundary ? (
                    <p className="mt-3 text-sm leading-6 text-[var(--lsh-muted)]">
                      {item.boundary}
                    </p>
                  ) : null}
                  <a
                    href={PRIORITY_ROUTES[item.key]}
                    className="lsh-action mt-3 inline-flex min-h-11 items-center gap-2 text-sm text-[var(--lsh-brand-red)] underline decoration-[var(--lsh-rule-strong)] underline-offset-4 transition-colors duration-200 hover:decoration-[var(--lsh-brand-red)] motion-reduce:transition-none"
                  >
                    {item.cta}
                    <span aria-hidden="true">→</span>
                  </a>
                </StaggerItem>
              ))}
            </Stagger>
            <div className="mt-4 border-t border-[var(--lsh-rule-strong)] pt-6">
              <Eyebrow>{about.longerTerm.eyebrow}</Eyebrow>
              <h3 className="mt-3 text-xl leading-7">{about.longerTerm.title}</h3>
              <p className="mt-3 text-sm leading-6 text-[var(--lsh-muted)]">
                {about.longerTerm.lead}
              </p>
              <p className="mt-3 text-sm leading-6 text-[var(--lsh-muted)]">
                {about.longerTerm.note}
              </p>
              <details className="lsh-disclosure group mt-3">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 text-sm font-medium transition-colors duration-200 hover:text-[var(--lsh-brand-red)] motion-reduce:transition-none">
                  {about.disclosures.opportunities}
                  <ChevronDown
                    size={16}
                    aria-hidden="true"
                    className="shrink-0 group-open:rotate-180"
                  />
                </summary>
                <ul className="mt-4 grid gap-5 sm:grid-cols-2">
                  {about.longerTerm.items.map((item) => (
                    <li key={item.title}>
                      <h4 className="text-base font-medium leading-6">{item.title}</h4>
                      <p className="mt-2 text-sm leading-6 text-[var(--lsh-muted)]">{item.text}</p>
                    </li>
                  ))}
                </ul>
              </details>
              <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
                <ActionLink action="advanced_therapeutics" variant="text">
                  {about.longerTerm.cta}
                </ActionLink>
                <ActionLink action="connected_care" variant="text">
                  {about.longerTerm.visionCta}
                </ActionLink>
              </div>
            </div>
          </div>
        </Container>
      </section>

      <LeadershipAndGovernance />

      <section className="lsh-section bg-[var(--lsh-charcoal)] text-white">
        <Container>
          <Reveal className="grid gap-7 lg:grid-cols-[1.4fr_0.6fr] lg:items-end lg:gap-12">
            <SectionHeading
              tone="onDark"
              eyebrow={about.connect.eyebrow}
              title={about.connect.title}
              description={about.connect.lead}
            />
            <div className="flex flex-wrap gap-3 lg:justify-end">
              <ActionLink action="general_inquiry">Contact LifeSupply</ActionLink>
              <ActionLink action="investor_information" variant="onDark">
                Investor information
              </ActionLink>
            </div>
          </Reveal>
        </Container>
      </section>

      <ProfileDialogs />
    </LifeSupplyLayout>
  );
}
