import Image from "next/image";
import { ChevronDown } from "lucide-react";

import { ActionLink } from "@/components/public-site/action-link";
import { GraphicBackdrop } from "@/components/public-site/graphic-backdrop";
import { LifeSupplyLayout } from "@/components/public-site/lifesupply-layout";
import {
  Container,
  PublicHero,
  SectionHeading,
} from "@/components/public-site/lifesupply-primitives";
import { Reveal, Stagger, StaggerItem } from "@/components/public-site/motion";
import { AnchoredSection } from "@/components/public-site/on-this-page";
import { PortalConcept } from "@/components/public-site/portal-concept";
import { SectionNav } from "@/components/public-site/section-nav";
import { IconBadge } from "@/components/public-site/sections";
import type { ActionKey } from "@/lib/public-site/actions";
import { getGraphic } from "@/lib/public-site/graphics";
import { iconForTitle } from "@/lib/public-site/icon-map";
import { LIFE_SUPPLY_CONTENT } from "@/lib/public-site/lifesupply-content";

/**
 * Store products first, developing programs and tools next, then specialty
 * opportunities under evaluation. Every consolidated fragment remains outside
 * a disclosure. Optional detail stays in the HTML through native details;
 * the shared portal retains its fictional, progressively enhanced example.
 */
export function PharmacySolutionsPage() {
  const { hub, products, relationships, programs, tools, specialty, closing } =
    LIFE_SUPPLY_CONTENT.pharmacy;
  const [primary, secondary] = hub.actions as readonly ActionKey[];
  const illustration = getGraphic(hub.graphic);

  return (
    <LifeSupplyLayout>
      <PublicHero
        media={<GraphicBackdrop graphic="pharmacy" position="75% 60%" dim accent={false} />}
        aside={
          <Image
            src={illustration.src}
            alt={illustration.alt}
            width={illustration.width}
            height={illustration.height}
            sizes="(min-width: 1024px) 34vw, 70vw"
            className="h-auto w-full max-w-[20rem] lg:max-w-[23rem]"
            priority
            draggable={false}
          />
        }
        eyebrow={hub.eyebrow}
        title={hub.title}
        description={hub.intro[0]}
        status={hub.status}
        actions={
          <>
            {primary ? <ActionLink action={primary} /> : null}
            {secondary ? <ActionLink action={secondary} variant="onDark" /> : null}
          </>
        }
      />

      <SectionNav items={LIFE_SUPPLY_CONTENT.pharmacy.sections} />

      <AnchoredSection id="products" offset="sectionNav" className="lsh-section">
        <Container>
          <Reveal>
            <SectionHeading
              eyebrow={products.eyebrow}
              title={products.title}
              description={products.intro[0]}
            />
          </Reveal>
          <Stagger as="ul" className="mt-8 grid gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">
            {products.categories.map((category) => {
              const graphic = getGraphic(category.graphic);
              return (
                <StaggerItem key={category.title} as="li" className="min-w-0">
                  <figure className="relative aspect-[16/10] overflow-hidden bg-[var(--lsh-surface)]">
                    <Image
                      src={graphic.src}
                      alt={graphic.alt}
                      fill
                      sizes="(min-width: 1024px) 25vw, (min-width: 640px) 50vw, 100vw"
                      className="object-cover"
                    />
                  </figure>
                  <h3 className="mt-4 text-lg leading-7 text-[var(--lsh-charcoal)]">
                    {category.title.charAt(0) + category.title.slice(1).toLowerCase()}
                  </h3>
                  <p className="mt-2 text-sm leading-6 text-[var(--lsh-muted)]">{category.text}</p>
                </StaggerItem>
              );
            })}
          </Stagger>
          <Reveal className="mt-8 border-t border-[var(--lsh-rule)] pt-6">
            <p className="max-w-3xl text-base leading-7 text-[var(--lsh-muted)]">
              {products.intro[1]}
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <ActionLink action={products.action as ActionKey}>{products.actionLabel}</ActionLink>
              <ActionLink action={products.secondaryAction as ActionKey} variant="text">
                {products.secondaryLabel}
              </ActionLink>
            </div>
            <p className="mt-4 max-w-3xl text-sm leading-6 text-[var(--lsh-muted)]">
              {products.closing}
            </p>
          </Reveal>
        </Container>
      </AnchoredSection>

      <AnchoredSection
        id="relationships"
        offset="sectionNav"
        className="lsh-section border-y border-[var(--lsh-rule)] bg-[var(--lsh-warm)]"
      >
        <Container className="grid gap-8 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16">
          <Reveal>
            <SectionHeading eyebrow={relationships.eyebrow} title={relationships.title} />
            <p className="mt-4 text-base leading-7 text-[var(--lsh-muted)]">{hub.intro[1]}</p>
          </Reveal>
          <Stagger as="ul" className="divide-y divide-[var(--lsh-rule-strong)]">
            {relationships.items.map((item) => (
              <StaggerItem key={item.title} as="li" className="py-6 first:pt-0 last:pb-0">
                <p className="text-sm font-medium leading-6 text-[var(--lsh-brand-red)]">
                  {item.status}
                </p>
                <h3 className="mt-2 text-xl leading-7 text-[var(--lsh-charcoal)]">{item.title}</h3>
                <p className="mt-3 text-base leading-7 text-[var(--lsh-muted)]">{item.text}</p>
                <ActionLink action={item.action as ActionKey} variant="text" className="mt-3">
                  {item.label}
                </ActionLink>
              </StaggerItem>
            ))}
          </Stagger>
        </Container>
      </AnchoredSection>

      <AnchoredSection
        id="partner-program"
        offset="sectionNav"
        className="lsh-section bg-[var(--lsh-charcoal)] text-white"
      >
        <Container>
          <div className="grid gap-8 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16">
            <Reveal>
              <SectionHeading
                tone="onDark"
                eyebrow={programs.eyebrow}
                title={programs.title}
                description={programs.intro[0]}
              />
              <p className="mt-5 border-l-2 border-[var(--lsh-red-on-ink)] pl-5 text-base leading-7 text-white/90">
                {programs.status}
              </p>
              <p className="mt-5 text-sm leading-6 text-white/75">{programs.intro[1]}</p>
            </Reveal>
            <Stagger as="ol" className="grid gap-x-8 gap-y-7 sm:grid-cols-2">
              {programs.steps.map((step) => (
                <StaggerItem key={step.index} as="li" className="border-t border-white/25 pt-5">
                  <span
                    className="text-sm font-medium text-[var(--lsh-red-on-ink)]"
                    aria-hidden="true"
                  >
                    {step.index.padStart(2, "0")}
                  </span>
                  <h3 className="mt-3 text-xl leading-7 text-white">{step.title}</h3>
                  <p className="mt-3 text-sm leading-6 text-white/80">{step.text}</p>
                </StaggerItem>
              ))}
            </Stagger>
          </div>
          <Reveal className="mt-8 grid gap-6 border-t border-white/25 pt-6 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16">
            <p className="text-base leading-7 text-white/85">{programs.supporting}</p>
            <div>
              <p className="text-sm leading-6 text-white/80">
                {programs.categoriesLead}{" "}
                <span className="text-white">{programs.categories.join(", ")}</span>.{" "}
                {programs.categoriesNote}
              </p>
              <ActionLink action={programs.action as ActionKey} variant="onDark" className="mt-5">
                {programs.actionLabel}
              </ActionLink>
            </div>
          </Reveal>
        </Container>
      </AnchoredSection>

      <AnchoredSection id="tools" offset="sectionNav" className="lsh-section">
        <Container>
          <Reveal>
            <SectionHeading
              eyebrow={tools.eyebrow}
              title={tools.title}
              description={tools.paragraphs[0]}
            />
            <p className="mt-5 max-w-3xl border-l-2 border-[var(--lsh-brand-red)] pl-5 text-base leading-7 text-[var(--lsh-charcoal)]">
              {tools.status}
            </p>
          </Reveal>
          <details className="lsh-disclosure group mt-6 border-y border-[var(--lsh-rule)] py-4">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-5">
              <h3 className="text-lg leading-7">{tools.capabilitiesTitle}</h3>
              <ChevronDown
                size={18}
                aria-hidden="true"
                className="shrink-0 text-[var(--lsh-brand-red)] transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none"
              />
            </summary>
            <p className="mt-4 max-w-3xl text-base leading-7 text-[var(--lsh-muted)]">
              {tools.paragraphs[1]}
            </p>
            <ul className="mt-5 grid gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
              {tools.capabilities.map((capability) => (
                <li
                  key={capability}
                  className="border-l-2 border-[var(--lsh-rule)] pl-4 text-sm leading-6 text-[var(--lsh-muted)]"
                >
                  {capability}
                </li>
              ))}
            </ul>
          </details>
          <details className="lsh-disclosure group mt-6 border-y border-[var(--lsh-rule)] py-4">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-5">
              <h3 className="text-lg leading-7">{tools.concept.label}</h3>
              <ChevronDown
                size={18}
                aria-hidden="true"
                className="shrink-0 text-[var(--lsh-brand-red)] transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none"
              />
            </summary>
            <div className="mt-5 min-w-0">
              <PortalConcept
                demo="pharmacy"
                label={tools.concept.label}
                note={tools.concept.note}
                viewsLabel={tools.concept.viewsLabel}
                views={tools.concept.views}
              />
            </div>
          </details>
          <p className="mt-3 text-sm leading-6 text-[var(--lsh-muted)]">{tools.concept.note}</p>
        </Container>
      </AnchoredSection>

      <AnchoredSection
        id="specialty"
        offset="sectionNav"
        className="lsh-section border-y border-[var(--lsh-rule)] bg-[var(--lsh-warm)]"
      >
        <Container className="grid gap-8 lg:grid-cols-[1.1fr_0.9fr] lg:gap-16">
          <Reveal>
            <SectionHeading eyebrow={specialty.eyebrow} title={specialty.title} />
            <p className="mt-4 text-sm font-medium leading-6 text-[var(--lsh-brand-red)]">
              {specialty.status}
            </p>
            <p className="mt-4 text-base leading-7 text-[var(--lsh-muted)]">
              {specialty.paragraphs[0]}
            </p>
            <p className="mt-4 border-l-2 border-[var(--lsh-brand-red)] pl-5 text-base leading-7 text-[var(--lsh-charcoal)]">
              {specialty.paragraphs[3]}
            </p>
            <details className="lsh-disclosure group mt-5 border-y border-[var(--lsh-rule)] py-4">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-5">
                <h3 className="text-lg leading-7">Assessment and regulatory requirements</h3>
                <ChevronDown
                  size={18}
                  aria-hidden="true"
                  className="shrink-0 text-[var(--lsh-brand-red)] transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none"
                />
              </summary>
              <div className="mt-4 grid gap-4 text-base leading-7 text-[var(--lsh-muted)]">
                {specialty.paragraphs.slice(1, 3).map((paragraph) => (
                  <p key={paragraph}>{paragraph}</p>
                ))}
              </div>
            </details>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              {specialty.actions.map((action, index) => (
                <ActionLink
                  key={action}
                  action={action as ActionKey}
                  variant={index === 0 ? "primary" : "text"}
                >
                  {specialty.actionLabels[index]}
                </ActionLink>
              ))}
            </div>
          </Reveal>
          <Reveal>
            <h3 className="text-xl leading-7 text-[var(--lsh-charcoal)]">{specialty.areasTitle}</h3>
            <ul className="mt-5 divide-y divide-[var(--lsh-rule)]">
              {specialty.areas.map((area) => (
                <li key={area.title} className="flex gap-4 py-5 first:pt-0">
                  <IconBadge icon={iconForTitle(area.title)} size={18} />
                  <div className="min-w-0">
                    <h4 className="text-lg leading-7 text-[var(--lsh-charcoal)]">{area.title}</h4>
                    <p className="mt-2 text-sm leading-6 text-[var(--lsh-muted)]">{area.text}</p>
                  </div>
                </li>
              ))}
            </ul>
            <p className="mt-5 border-t border-[var(--lsh-rule)] pt-5 text-sm leading-6 text-[var(--lsh-muted)]">
              {specialty.investorNote}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-3">
              <ActionLink action={specialty.investorAction as ActionKey} variant="text">
                {specialty.investorLabel}
              </ActionLink>
              <ActionLink action={specialty.visionAction as ActionKey} variant="text">
                {specialty.visionLabel}
              </ActionLink>
            </div>
          </Reveal>
        </Container>
      </AnchoredSection>

      <section className="lsh-section bg-[var(--lsh-charcoal)] text-white">
        <Container>
          <Reveal>
            <SectionHeading
              tone="onDark"
              eyebrow={closing.eyebrow}
              title={closing.title}
              description={closing.text}
            />
          </Reveal>
          <Stagger as="ul" className="mt-8 grid gap-8 md:grid-cols-3">
            {closing.actions.map((item) => (
              <StaggerItem
                key={item.action}
                as="li"
                className="flex flex-col border-t border-white/25 pt-5"
              >
                <h3 className="text-xl leading-7 text-white">{item.title}</h3>
                <p className="mt-3 text-base leading-7 text-white/80">{item.text}</p>
                <div className="mt-auto pt-5">
                  <ActionLink action={item.action as ActionKey} variant="onDark" />
                </div>
              </StaggerItem>
            ))}
          </Stagger>
          <div className="mt-8 grid gap-6 border-t border-white/25 pt-6 lg:grid-cols-[1.1fr_0.9fr] lg:gap-16">
            <div>
              <details className="lsh-disclosure group">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-5">
                  <h3 className="text-lg leading-7 text-white">{closing.checklistTitle}</h3>
                  <ChevronDown
                    size={18}
                    aria-hidden="true"
                    className="shrink-0 text-[var(--lsh-red-on-ink)] transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none"
                  />
                </summary>
                <ol className="mt-4 list-decimal space-y-3 pl-5 text-base leading-7 text-white/85">
                  {closing.checklist.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ol>
              </details>
              <p className="mt-3 text-sm leading-6 text-white/75">{closing.supporting}</p>
            </div>
            <Reveal className="lg:border-l lg:border-white/25 lg:pl-8">
              <p className="text-base leading-7 text-white/85">{closing.storesLead}</p>
              <ActionLink
                action={closing.storesAction as ActionKey}
                variant="onDark"
                className="mt-4"
              >
                {closing.storesLabel}
              </ActionLink>
            </Reveal>
          </div>
        </Container>
      </section>
    </LifeSupplyLayout>
  );
}
