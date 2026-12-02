import Image from "next/image";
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
import type { ActionKey } from "@/lib/public-site/actions";
import { getGraphic } from "@/lib/public-site/graphics";
import { LIFE_SUPPLY_CONTENT } from "@/lib/public-site/lifesupply-content";
import { METABOLIC_ROUTES, PHARMACY_ROUTES } from "@/lib/public-site/routes";

const DEVELOPING_ROUTES = {
  metabolic: METABOLIC_ROUTES.hub,
  pharmacy: PHARMACY_ROUTES.hub,
};

/** Approved enterprise slice: operating businesses first, detailed history on About. */
export function LifeSupplyHome() {
  const { homepage, about } = LIFE_SUPPLY_CONTENT;
  const hero = getGraphic("brandLifeSupply");
  return (
    <LifeSupplyLayout>
      <PublicHero
        treatment="editorial"
        size="home"
        eyebrow={homepage.eyebrow}
        title={homepage.title}
        description={homepage.description}
        media={
          <Image
            src={hero.src}
            alt={hero.alt}
            fill
            priority
            sizes="(min-width: 1024px) 45vw, 100vw"
            className="object-cover"
          />
        }
        actions={
          <>
            <ActionLink action="home_businesses" />
            <ActionLink action="investor_information" variant="onLight">
              Investor information
            </ActionLink>
          </>
        }
      />

      <section
        aria-labelledby="home-glance"
        className="border-b border-[var(--lsh-rule)] py-8 lg:py-10"
      >
        <Container className="grid gap-7 lg:grid-cols-[0.75fr_2.25fr] lg:items-center lg:gap-12">
          <div>
            <Eyebrow>{homepage.glance.eyebrow}</Eyebrow>
            <h2 id="home-glance" className="mt-3 text-xl leading-7">
              {homepage.glance.title}
            </h2>
          </div>
          <dl className="grid gap-6 sm:grid-cols-3">
            {homepage.publicMetrics.map((metric) => (
              <div key={metric.label} className="border-l-2 border-[var(--lsh-rule)] pl-5">
                <dt className="text-sm leading-6 text-[var(--lsh-muted)]">{metric.label}</dt>
                <dd className="mt-2">
                  <span data-stat="figure" className="lsh-proof-value block">
                    {metric.value}
                  </span>
                  <span className="mt-2 block text-sm text-[var(--lsh-muted)]">{metric.unit}</span>
                </dd>
              </div>
            ))}
          </dl>
        </Container>
      </section>

      <section id="businesses" className="lsh-section scroll-mt-24">
        <Container>
          <SectionHeading
            eyebrow={homepage.brands.eyebrow}
            title={homepage.brands.title}
            description={homepage.brands.description}
          />
          <div className="mt-10">
            <BrandGrid compact />
          </div>
        </Container>
      </section>

      <section className="lsh-section border-y border-[var(--lsh-rule)] bg-[var(--lsh-warm)]">
        <Container>
          <SectionHeading eyebrow={homepage.audiences.eyebrow} title={homepage.audiences.title} />
          <ul className="mt-10 grid gap-8 md:grid-cols-3">
            {homepage.audiences.items.map((item) => (
              <li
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
              </li>
            ))}
          </ul>
        </Container>
      </section>

      <section className="lsh-section">
        <Container className="grid gap-10 lg:grid-cols-[1fr_1fr] lg:gap-16">
          <div>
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
          </div>
          <div className="border-l-2 border-[var(--lsh-rule)] pl-6">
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
          </div>
        </Container>
      </section>

      <section className="bg-[var(--lsh-charcoal)] py-12 text-white">
        <Container className="grid gap-7 lg:grid-cols-[1.4fr_0.6fr] lg:items-center">
          <SectionHeading
            tone="onDark"
            eyebrow={homepage.closing.eyebrow}
            title={homepage.closing.title}
            description={homepage.closing.lead}
          />
          <div className="lg:justify-self-end">
            <ActionLink action="contact_directory">View all contact options</ActionLink>
            <p className="mt-4 max-w-sm text-sm leading-6 text-white/75">{homepage.closing.note}</p>
          </div>
        </Container>
      </section>
    </LifeSupplyLayout>
  );
}
