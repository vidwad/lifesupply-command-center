import Link from "next/link";

import { ActionLink } from "@/components/public-site/action-link";
import { BrandGrid } from "@/components/public-site/brand-grid";
import { LifeSupplyLayout } from "@/components/public-site/lifesupply-layout";
import {
  Container,
  Eyebrow,
  PublicHero,
  SectionHeading,
} from "@/components/public-site/lifesupply-primitives";
import { CountUp, Reveal, Stagger, StaggerItem } from "@/components/public-site/motion";
import { HeroBackdrop } from "@/components/public-site/parallax-band";
import type { ActionKey } from "@/lib/public-site/actions";
import { LIFE_SUPPLY_CONTENT } from "@/lib/public-site/lifesupply-content";
import { METABOLIC_ROUTES, PHARMACY_ROUTES } from "@/lib/public-site/routes";

const DEVELOPING_ROUTES = {
  metabolic: METABOLIC_ROUTES.hub,
  pharmacy: PHARMACY_ROUTES.hub,
};

/** Operating businesses first; decorative counting never changes approved proof. */
export function LifeSupplyHome() {
  const { homepage, about } = LIFE_SUPPLY_CONTENT;
  return (
    <LifeSupplyLayout>
      <PublicHero
        size="home"
        eyebrow={homepage.eyebrow}
        title={homepage.title}
        description={homepage.description}
        media={<HeroBackdrop band="data" prominence="full" position="72% 50%" />}
        scrim="light"
        actions={
          <>
            <ActionLink action="home_businesses" />
            <ActionLink action="investor_information" variant="onDark">
              Investor information
            </ActionLink>
          </>
        }
      />

      <section
        aria-labelledby="home-glance"
        className="lsh-proof-band relative overflow-hidden border-b border-white/20 bg-[var(--lsh-charcoal)] py-10 text-white lg:py-12"
      >
        <Container className="relative grid gap-8 lg:grid-cols-[0.75fr_2.25fr] lg:items-center lg:gap-12">
          <div>
            <Eyebrow tone="onDark">{homepage.glance.eyebrow}</Eyebrow>
            <h2 id="home-glance" className="mt-3 text-xl leading-7">
              {homepage.glance.title}
            </h2>
          </div>
          <dl className="grid gap-7 sm:grid-cols-3">
            {homepage.publicMetrics.map((metric, index) => (
              <div key={metric.label} className="lsh-proof-item border-t border-white/30 pt-4">
                <dt className="min-h-12 text-sm leading-6 text-white/80">{metric.label}</dt>
                <dd className="mt-2">
                  <CountUp
                    value={metric.value}
                    delay={index * 0.1}
                    className="lsh-proof-value lsh-proof-number block"
                    suffixClassName="text-[var(--lsh-red-on-ink)]"
                  />
                  <span className="mt-3 block text-sm text-white/80">{metric.unit}</span>
                </dd>
              </div>
            ))}
          </dl>
        </Container>
      </section>

      <section id="businesses" className="lsh-section scroll-mt-24">
        <Container>
          <Reveal>
            <SectionHeading
              eyebrow={homepage.brands.eyebrow}
              title={homepage.brands.title}
              description={homepage.brands.description}
            />
          </Reveal>
          <div className="mt-10">
            <BrandGrid compact />
          </div>
        </Container>
      </section>

      <section className="lsh-section border-y border-[var(--lsh-rule)] bg-[var(--lsh-warm)]">
        <Container>
          <Reveal>
            <SectionHeading eyebrow={homepage.audiences.eyebrow} title={homepage.audiences.title} />
          </Reveal>
          <Stagger as="ul" className="mt-10 grid gap-8 md:grid-cols-3">
            {homepage.audiences.items.map((item) => (
              <StaggerItem
                as="li"
                key={item.title}
                className="flex flex-col border-t border-[var(--lsh-rule-strong)] pt-5"
              >
                <h3 className="text-xl leading-7">{item.title}</h3>
                <p className="mt-4 text-base leading-7 text-[var(--lsh-muted)]">{item.text}</p>
                <ActionLink
                  action={item.action as ActionKey}
                  variant="text"
                  className="mt-auto pt-5"
                >
                  {item.label}
                </ActionLink>
              </StaggerItem>
            ))}
          </Stagger>
        </Container>
      </section>

      <section className="lsh-section">
        <Container className="grid gap-10 lg:grid-cols-[1fr_1fr] lg:gap-16">
          <Reveal>
            <SectionHeading
              eyebrow={homepage.direction.eyebrow}
              title={homepage.direction.title}
              description={homepage.direction.text}
            />
            <p className="mt-5 text-sm leading-6 text-[var(--lsh-muted)]">
              {homepage.direction.note}
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <ActionLink action="growth_strategy" variant="onLight" />
              <ActionLink action="about_group" variant="text" />
            </div>
          </Reveal>
          <Reveal
            pace="editorial"
            className="lsh-development-panel border-l-2 border-[var(--lsh-brand-red)] pl-6"
          >
            <h3 className="text-xl leading-7">{about.developing.title}</h3>
            <p className="mt-3 text-sm leading-6 text-[var(--lsh-muted)]">
              {about.developing.note}
            </p>
            <ul className="mt-5 divide-y divide-[var(--lsh-rule)]">
              {about.developing.items.map((item) => (
                <li key={item.key} className="py-5 first:pt-0">
                  <span className="text-xs font-medium text-[var(--lsh-brand-red)]">
                    {item.status}
                  </span>
                  <h4 className="mt-2 text-lg leading-7">
                    <Link
                      href={DEVELOPING_ROUTES[item.key]}
                      aria-label={item.title}
                      className="underline decoration-[var(--lsh-rule-strong)] underline-offset-4 hover:text-[var(--lsh-brand-red)]"
                    >
                      {item.title}
                    </Link>
                  </h4>
                  <p className="mt-2 text-sm leading-6 text-[var(--lsh-muted)]">{item.detail}</p>
                </li>
              ))}
            </ul>
            <ActionLink action="connected_care" variant="text" />
          </Reveal>
        </Container>
      </section>

      <section className="bg-[var(--lsh-charcoal)] py-12 text-white">
        <Container className="grid gap-7 lg:grid-cols-[1.4fr_0.6fr] lg:items-center">
          <Reveal>
            <SectionHeading
              tone="onDark"
              eyebrow={homepage.closing.eyebrow}
              title={homepage.closing.title}
              description={homepage.closing.lead}
            />
          </Reveal>
          <div className="lg:justify-self-end">
            <ActionLink action="contact_directory">View all contact options</ActionLink>
            <p className="mt-4 max-w-sm text-sm leading-6 text-white/75">{homepage.closing.note}</p>
          </div>
        </Container>
      </section>
    </LifeSupplyLayout>
  );
}
