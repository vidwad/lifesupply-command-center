import { ChevronDown } from "lucide-react";

import { ActionLink } from "@/components/public-site/action-link";
import { ConnectedCareSection } from "@/components/public-site/connected-care/connected-care-section";
import { GraphicBackdrop } from "@/components/public-site/graphic-backdrop";
import { LifeSupplyLayout } from "@/components/public-site/lifesupply-layout";
import {
  Container,
  Eyebrow,
  PublicHero,
  SectionHeading,
} from "@/components/public-site/lifesupply-primitives";
import { Reveal, Stagger, StaggerItem } from "@/components/public-site/motion";
import { AnchoredSection } from "@/components/public-site/on-this-page";
import { SectionNav } from "@/components/public-site/section-nav";
import { GraphicBand, IconBadge } from "@/components/public-site/sections";
import type { ActionKey } from "@/lib/public-site/actions";
import { iconForTitle } from "@/lib/public-site/icon-map";
import { LIFE_SUPPLY_CONTENT } from "@/lib/public-site/lifesupply-content";

/** A written status stays readable independently of its colour or placement. */
function StatusLine({ value, onDark = false }: { value: string; onDark?: boolean }) {
  return (
    <p
      className={`inline-block border px-3 py-1.5 text-sm font-medium leading-6 ${
        onDark
          ? "border-[var(--lsh-red-on-ink)] text-[var(--lsh-red-on-ink)]"
          : "border-[var(--lsh-rule-strong)] text-[var(--lsh-charcoal)]"
      }`}
    >
      {value}
    </p>
  );
}

/**
 * A development vision, not an integrated clinical service. The operating
 * foundation is visible before the model; every existing fragment remains
 * outside disclosures, and the model keeps its typed, progressively enhanced
 * content. Shared motion supplies once-only rises without hiding server text.
 */
export function ConnectedCarePage() {
  const {
    hero,
    challenge,
    diagram,
    example,
    band,
    principles,
    pharmacy,
    sequence,
    value,
    closing,
  } = LIFE_SUPPLY_CONTENT.connectedCare;
  const existingNodes = diagram.nodes.filter((node) => node.statusKind === "existing");
  const proposedNodes = diagram.nodes.filter((node) => node.statusKind !== "existing");

  return (
    <LifeSupplyLayout>
      <PublicHero
        media={<GraphicBackdrop graphic={hero.graphic} position="60% 50%" />}
        scrim="light"
        eyebrow={hero.eyebrow}
        title={hero.title}
        description={hero.intro[0]}
        status={hero.status}
        actions={
          <>
            {hero.actions.map((item, index) => (
              <ActionLink
                key={item.action}
                action={item.action as ActionKey}
                variant={index === 0 ? "primary" : "onDark"}
              >
                {item.label}
              </ActionLink>
            ))}
          </>
        }
      />

      <SectionNav items={LIFE_SUPPLY_CONTENT.connectedCare.sections} />

      <section
        aria-labelledby="connected-care-status"
        className="border-b border-[var(--lsh-rule)] bg-[var(--lsh-warm)] py-8 lg:py-10"
      >
        <Container>
          <Reveal>
            <h2 id="connected-care-status" className="text-xl leading-7 sm:text-2xl">
              What operates today, and what is proposed.
            </h2>
          </Reveal>
          <Stagger as="dl" className="mt-6 grid gap-7 md:grid-cols-3 md:gap-8">
            <StaggerItem className="border-l-2 border-[var(--lsh-charcoal)] pl-5">
              <dt className="text-sm font-medium leading-6 text-[var(--lsh-charcoal)]">
                {diagram.nodes[0].status}
              </dt>
              <dd className="mt-3 space-y-2 text-base leading-7">
                {existingNodes.map((node) => (
                  <p key={node.key}>{node.title}</p>
                ))}
              </dd>
            </StaggerItem>
            <StaggerItem className="border-l-2 border-[var(--lsh-rule-strong)] pl-5">
              <dt className="text-sm font-medium leading-6 text-[var(--lsh-brand-red)]">
                {sequence.steps[1].status}
              </dt>
              <dd className="mt-3 text-base leading-7">
                Organizational purchasing and supply portals.
              </dd>
            </StaggerItem>
            <StaggerItem className="border-l-2 border-dashed border-[var(--lsh-brand-red)] pl-5">
              <dt className="text-sm font-medium leading-6 text-[var(--lsh-brand-red)]">
                Proposed and under evaluation
              </dt>
              <dd className="mt-3 space-y-2 text-base leading-7">
                {proposedNodes.map((node) => (
                  <p key={node.key}>
                    {node.title}
                    <span className="block text-sm leading-6 text-[var(--lsh-muted)]">
                      {node.status}
                    </span>
                  </p>
                ))}
                <p>
                  {diagram.technology.title}
                  <span className="block text-sm leading-6 text-[var(--lsh-muted)]">
                    {diagram.technology.status}
                  </span>
                </p>
              </dd>
            </StaggerItem>
          </Stagger>
        </Container>
      </section>

      <AnchoredSection id="challenge" offset="sectionNav" className="lsh-section">
        <Container className="grid gap-9 lg:grid-cols-[1.1fr_0.9fr] lg:gap-16">
          <Reveal>
            <SectionHeading
              eyebrow={challenge.eyebrow}
              title={challenge.title}
              description={challenge.paragraphs}
            />
            <p className="mt-6 max-w-2xl border-l-2 border-[var(--lsh-brand-red)] pl-5 text-sm leading-6 text-[var(--lsh-charcoal)]">
              {challenge.ownership}
            </p>
          </Reveal>
          <Reveal>
            <h3 className="text-xl leading-7">{challenge.benefitsTitle}</h3>
            <ul className="mt-4 divide-y divide-[var(--lsh-rule)] border-y border-[var(--lsh-rule)]">
              {challenge.benefits.map((benefit) => (
                <li key={benefit} className="py-3 text-base leading-7 text-[var(--lsh-charcoal)]">
                  {benefit}
                </li>
              ))}
            </ul>
            <p className="mt-4 text-sm leading-6 text-[var(--lsh-muted)]">
              {challenge.benefitsNote}
            </p>
          </Reveal>
        </Container>
      </AnchoredSection>

      <AnchoredSection
        id="model"
        offset="sectionNav"
        className="lsh-section border-y border-[var(--lsh-rule)] bg-[var(--lsh-warm)]"
      >
        <Container>
          <Reveal>
            <SectionHeading
              eyebrow={diagram.eyebrow}
              title={diagram.title}
              description={diagram.intro}
            />
            <p className="mt-4 max-w-3xl text-base leading-7 text-[var(--lsh-muted)]">
              {hero.intro[1]}
            </p>
          </Reveal>
          {/* Local readability overrides leave shared diagram logic and layout intact. */}
          <Reveal className="mt-8 [&_.lsh-cc-note]:text-sm [&_.lsh-cc_.lsh-display:not(h3):not(button)]:text-sm [&_.lsh-cc_button.lsh-display]:text-base [&_.lsh-cc_summary]:text-sm">
            <ConnectedCareSection diagram={diagram} />
          </Reveal>
        </Container>
      </AnchoredSection>

      <AnchoredSection id="example" offset="sectionNav" className="lsh-section">
        <Container className="grid gap-9 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
          <Reveal>
            <SectionHeading eyebrow={example.eyebrow} title={example.title} />
            <p className="mt-5 max-w-md border-l-2 border-[var(--lsh-brand-red)] pl-5 text-sm leading-6 text-[var(--lsh-charcoal)]">
              {example.label}
            </p>
          </Reveal>
          <Stagger as="ol" className="grid gap-0">
            {example.steps.map((step, index) => (
              <StaggerItem
                key={step.title}
                as="li"
                className="relative border-l border-[var(--lsh-rule-strong)] pb-7 pl-8 last:pb-0 sm:pl-10"
              >
                <span
                  aria-hidden="true"
                  className="absolute -left-4 top-0 inline-flex h-8 w-8 items-center justify-center border border-[var(--lsh-brand-red)] bg-[var(--lsh-paper)] text-sm font-medium text-[var(--lsh-brand-red)]"
                >
                  {index + 1}
                </span>
                <h3 className="pt-0.5 text-xl leading-7 text-[var(--lsh-charcoal)]">
                  {step.title}
                </h3>
                <p className="mt-2 text-base leading-7 text-[var(--lsh-muted)]">{step.text}</p>
                {index + 1 === example.branch.step ? (
                  <aside className="mt-4 border-l-2 border-dashed border-[var(--lsh-brand-red)] bg-[var(--lsh-warm)] p-5">
                    <h4 className="text-base font-medium leading-6 text-[var(--lsh-charcoal)]">
                      {example.branch.title}
                    </h4>
                    <p className="mt-2 text-sm leading-6 text-[var(--lsh-muted)]">
                      {example.branch.text}
                    </p>
                  </aside>
                ) : null}
              </StaggerItem>
            ))}
          </Stagger>
        </Container>
      </AnchoredSection>

      <GraphicBand graphic={band.graphic} eyebrow={band.eyebrow} statement={band.statement} />

      <AnchoredSection id="principles" offset="sectionNav" className="lsh-section">
        <Container className="grid gap-9 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
          <Reveal>
            <SectionHeading eyebrow={principles.eyebrow} title={principles.title} />
          </Reveal>
          <Stagger
            as="ul"
            className="divide-y divide-[var(--lsh-rule)] border-y border-[var(--lsh-rule)]"
          >
            {principles.items.map((item) => (
              <StaggerItem key={item.title} as="li" className="flex items-start gap-5 py-6">
                <IconBadge icon={iconForTitle(item.title)} />
                <div className="min-w-0">
                  <h3 className="text-xl leading-7 text-[var(--lsh-charcoal)]">{item.title}</h3>
                  <p className="mt-2 text-base leading-7 text-[var(--lsh-muted)]">{item.text}</p>
                </div>
              </StaggerItem>
            ))}
          </Stagger>
        </Container>
      </AnchoredSection>

      <AnchoredSection
        id="pharmacy"
        offset="sectionNav"
        className="lsh-section bg-[var(--lsh-charcoal)] text-white"
      >
        <Container>
          <Reveal>
            <Eyebrow tone="onDark">{pharmacy.eyebrow}</Eyebrow>
            <div className="mt-4 grid gap-5 lg:grid-cols-[1.3fr_0.7fr] lg:items-start lg:gap-12">
              <SectionHeading
                tone="onDark"
                eyebrow=""
                title={pharmacy.title}
                description={pharmacy.intro}
              />
              <div className="lg:justify-self-end">
                <StatusLine value={pharmacy.status} onDark />
                <p className="mt-4 max-w-sm text-sm leading-6 text-white/85">{pharmacy.note}</p>
              </div>
            </div>
          </Reveal>
          <div className="mt-8 grid gap-9 border-t border-white/20 pt-8 lg:grid-cols-2 lg:gap-16">
            <Reveal>
              <h3 className="text-xl leading-7">{pharmacy.addsTitle}</h3>
              <ol className="mt-4 divide-y divide-white/20 border-y border-white/20">
                {pharmacy.adds.map((item, index) => (
                  <li key={item} className="flex items-baseline gap-4 py-3">
                    <span
                      aria-hidden="true"
                      className="shrink-0 text-sm font-medium text-[var(--lsh-red-on-ink)]"
                    >
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <span className="text-base leading-7 text-white/85">{item}</span>
                  </li>
                ))}
              </ol>
              <p className="mt-5 border-l-2 border-[var(--lsh-red-on-ink)] pl-5 text-sm leading-6 text-white/85">
                {pharmacy.safeguard}
              </p>
              <p className="mt-4 text-sm leading-6 text-white/75">{pharmacy.assessment}</p>
            </Reveal>
            <Reveal>
              <h3 className="text-xl leading-7">{pharmacy.compoundingTitle}</h3>
              <div className="mt-4 grid gap-4 text-base leading-7 text-white/80">
                {pharmacy.compounding.map((paragraph) => (
                  <p key={paragraph}>{paragraph}</p>
                ))}
              </div>
              <details className="lsh-disclosure group mt-6 border-y border-white/25 py-3">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 text-base font-medium leading-6 text-white transition-colors duration-150 hover:text-[var(--lsh-red-on-ink)] motion-reduce:transition-none [&::-webkit-details-marker]:hidden">
                  {pharmacy.distinctionTitle}
                  <ChevronDown
                    size={18}
                    aria-hidden="true"
                    className="shrink-0 transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none"
                  />
                </summary>
                <ul className="mb-2 mt-3 grid gap-3">
                  {pharmacy.distinction.map((item) => (
                    <li
                      key={item}
                      className="border-t border-white/20 pt-3 text-sm leading-6 text-white/80"
                    >
                      {item}
                    </li>
                  ))}
                </ul>
              </details>
            </Reveal>
          </div>
          <Reveal className="mt-8 flex flex-wrap gap-3 border-t border-white/20 pt-6">
            {pharmacy.actions.map((item) => (
              <ActionLink key={item.action} action={item.action as ActionKey} variant="onDark">
                {item.label}
              </ActionLink>
            ))}
          </Reveal>
        </Container>
      </AnchoredSection>

      <AnchoredSection
        id="sequence"
        offset="sectionNav"
        className="lsh-section border-b border-[var(--lsh-rule)] bg-[var(--lsh-warm)]"
      >
        <Container className="grid gap-9 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
          <Reveal>
            <SectionHeading eyebrow={sequence.eyebrow} title={sequence.title} />
            <p className="mt-5 max-w-xl text-sm leading-6 text-[var(--lsh-muted)]">
              {sequence.note}
            </p>
          </Reveal>
          <Stagger
            as="ol"
            className="divide-y divide-[var(--lsh-rule)] border-y border-[var(--lsh-rule)]"
          >
            {sequence.steps.map((step, index) => (
              <StaggerItem
                key={step.title}
                as="li"
                className="grid grid-cols-[2rem_1fr] items-start gap-x-4 gap-y-3 py-5 sm:grid-cols-[2rem_1fr_auto] sm:gap-x-5"
              >
                <span
                  aria-hidden="true"
                  className="pt-1 text-lg font-medium leading-7 text-[var(--lsh-brand-red)]"
                >
                  {String(index + 1).padStart(2, "0")}
                </span>
                <h3 className="pt-1 text-lg leading-7 text-[var(--lsh-charcoal)]">{step.title}</h3>
                <div className="col-start-2 sm:col-start-3">
                  <StatusLine value={step.status} />
                </div>
              </StaggerItem>
            ))}
          </Stagger>
        </Container>
      </AnchoredSection>

      <AnchoredSection id="value" offset="sectionNav" className="lsh-section">
        <Container className="grid gap-9 lg:grid-cols-[1.1fr_0.9fr] lg:gap-16">
          <Reveal>
            <SectionHeading eyebrow={value.eyebrow} title={value.title} />
            <p className="mt-5 max-w-2xl text-lg leading-8 text-[var(--lsh-charcoal)]">
              {value.statement}
            </p>
            <div className="mt-6">
              <ActionLink action={value.action as ActionKey} variant="text">
                {value.actionLabel}
              </ActionLink>
            </div>
          </Reveal>
          <Reveal>
            <ul className="divide-y divide-[var(--lsh-rule)] border-y border-[var(--lsh-rule)]">
              {value.items.map((item) => (
                <li key={item} className="py-3 text-base leading-7 text-[var(--lsh-charcoal)]">
                  {item}
                </li>
              ))}
            </ul>
            <p className="mt-4 text-sm leading-6 text-[var(--lsh-muted)]">{value.note}</p>
          </Reveal>
        </Container>
      </AnchoredSection>

      <section className="bg-[var(--lsh-charcoal)] py-10 text-white lg:py-12">
        <Container className="grid gap-7 lg:grid-cols-[1.1fr_0.9fr] lg:items-center lg:gap-12">
          <Reveal>
            <SectionHeading
              tone="onDark"
              eyebrow={closing.eyebrow}
              title={closing.title}
              description={closing.text}
            />
          </Reveal>
          <Reveal>
            <div className="flex flex-wrap gap-3">
              {closing.actions.map((item, index) => (
                <ActionLink
                  key={item.action}
                  action={item.action as ActionKey}
                  variant={index === 0 ? "primary" : "onDark"}
                >
                  {item.label}
                </ActionLink>
              ))}
            </div>
            <p className="mt-4 text-sm leading-6 text-white/75">
              The partnership action opens your email application; it does not submit an inquiry on
              this website.
            </p>
          </Reveal>
        </Container>
      </section>
    </LifeSupplyLayout>
  );
}
