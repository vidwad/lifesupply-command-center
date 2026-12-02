import { ArrowDown, ArrowUp, ChevronDown, ExternalLink } from "lucide-react";

import { ActionLink } from "@/components/public-site/action-link";
import { GraphicBackdrop } from "@/components/public-site/graphic-backdrop";
import { LifeSupplyLayout } from "@/components/public-site/lifesupply-layout";
import {
  Container,
  PublicHero,
  SectionHeading,
} from "@/components/public-site/lifesupply-primitives";
import {
  MetabolicCoordinationGrid,
  MetabolicEditorialVisual,
  MetabolicHeroVisual,
  MetabolicReplenishmentRhythm,
} from "@/components/public-site/metabolic-visuals";
import { Reveal, Stagger, StaggerItem } from "@/components/public-site/motion";
import { AnchoredSection } from "@/components/public-site/on-this-page";
import { IconBadge } from "@/components/public-site/sections";
import { SupplyRolesDiagram } from "@/components/public-site/supply-roles-diagram";
import type { ActionKey } from "@/lib/public-site/actions";
import { getBrand, getBrandCategory } from "@/lib/public-site/brands";
import {
  commercialModel,
  metabolic,
  type KitPathway,
  type PathwayGroup,
} from "@/lib/public-site/content/metabolic";
import { iconForTitle } from "@/lib/public-site/icon-map";

/** The pathways of one kind, in the order the content model lists them. */
const byGroup = (key: PathwayGroup) => metabolic.kits.filter((kit) => kit.group === key);

/** Keep the published names, with sentence-case presentation and GLP-1 intact. */
function pathwayLabel(label: string) {
  const [first, ...rest] = label.split(" ");
  return [first, ...rest.map((word) => word.toLowerCase())].join(" ");
}

/**
 * One introduction and reference page for the proposed supply service.
 * All eight legacy pathway targets remain visible outside native disclosures.
 * Existing hero and editorial imagery retain their original sources and crops.
 */
export function MetabolicHealthPage() {
  const { hub } = metabolic;
  const [primary, secondary] = hub.actions as readonly ActionKey[];
  return (
    <LifeSupplyLayout>
      <PublicHero
        media={
          <>
            <GraphicBackdrop graphic="metabolicSupplies" position="80% 50%" />
            <MetabolicHeroVisual />
          </>
        }
        eyebrow={hub.eyebrow}
        title={hub.title}
        description={hub.intro}
        actions={
          <>
            <p className="basis-full text-sm leading-6 text-white/85">{hub.status}</p>
            {primary ? <ActionLink action={primary} /> : null}
            {secondary ? <ActionLink action={secondary} variant="onDark" /> : null}
          </>
        }
      />
      <nav aria-label="On this page" className="border-b border-[var(--lsh-rule)] py-3">
        <Container className="flex flex-wrap items-center gap-x-8 gap-y-1">
          <p className="text-sm font-medium text-[var(--lsh-brand-red)]">On this page</p>
          <ul className="flex flex-wrap gap-x-6 gap-y-1">
            {metabolic.sections.map((section) => (
              <li key={section.href}>
                <a
                  href={section.href}
                  className="lsh-action inline-flex items-center gap-2 text-sm text-[var(--lsh-charcoal)] underline decoration-[var(--lsh-rule-strong)] underline-offset-4 transition-colors duration-150 hover:text-[var(--lsh-brand-red)]"
                >
                  {section.label}
                </a>
              </li>
            ))}
          </ul>
        </Container>
      </nav>
      <ValueSection />
      <SupplyModelSection />
      <PathwaysSection />
      <ReplenishmentSection />
      <CollaborationSection />
      <ClosingBand />
      <BoundariesBand />
    </LifeSupplyLayout>
  );
}

const VALUE_ICONS = ["stethoscope", "pill", "heart"] as const;

/** Who it would help, before the configuration detail. */
function ValueSection() {
  const { value } = metabolic.hub;
  return (
    <section className="lsh-section">
      <Container className="grid gap-8 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
        <Reveal>
          <SectionHeading eyebrow={value.eyebrow} title={value.title} description={value.intro} />
        </Reveal>
        <Stagger as="ul" className="divide-y divide-[var(--lsh-rule)]">
          {value.items.map((item, index) => (
            <StaggerItem as="li" key={item.title} className="flex gap-4 py-5 first:pt-0 last:pb-0">
              <IconBadge icon={VALUE_ICONS[index] ?? "users"} size={18} />
              <div className="min-w-0">
                <h3 className="text-xl leading-7 text-[var(--lsh-charcoal)]">{item.title}</h3>
                <p className="mt-2 text-base leading-7 text-[var(--lsh-muted)]">{item.text}</p>
              </div>
            </StaggerItem>
          ))}
        </Stagger>
      </Container>
    </section>
  );
}

/** Two distinct arrangements, without repeating the same four parts as a diagram and cards. */
function SupplyModelSection() {
  const model = commercialModel;
  return (
    <section className="lsh-section border-y border-[var(--lsh-rule)] bg-[var(--lsh-warm)]">
      <Container>
        <Reveal>
          <SectionHeading eyebrow={model.eyebrow} title={model.title} description={model.intro} />
        </Reveal>
        <div className="mt-8 grid gap-8 lg:grid-cols-2 lg:gap-12">
          {(["store", "service"] as const).map((kind) => (
            <div
              key={kind}
              className={`min-w-0 border-t-2 pt-5 ${
                kind === "service"
                  ? "border-dashed border-[var(--lsh-rule-strong)]"
                  : "border-[var(--lsh-charcoal)]"
              }`}
            >
              <Reveal className="flex flex-wrap items-baseline justify-between gap-3">
                <h3 className="text-2xl leading-8">{model.kinds[kind].title}</h3>
                <p className="text-sm font-medium text-[var(--lsh-brand-red)]">
                  {model.kinds[kind].status}
                </p>
              </Reveal>
              <Stagger as="ul" className="mt-5 divide-y divide-[var(--lsh-rule)]">
                {model.items
                  .filter((item) => item.kind === kind)
                  .map((item) => (
                    <StaggerItem as="li" key={item.key} className="py-5 first:pt-0 last:pb-0">
                      <h4 className="text-xl leading-7">{item.title}</h4>
                      <p className="mt-2 text-base leading-7 text-[var(--lsh-muted)]">
                        {item.summary}
                      </p>
                      <details className="lsh-disclosure group mt-3">
                        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 text-sm font-medium text-[var(--lsh-charcoal)] transition-colors duration-150 hover:text-[var(--lsh-brand-red)] [&::-webkit-details-marker]:hidden">
                          Arrangement and responsibilities
                          <ChevronDown
                            size={18}
                            aria-hidden="true"
                            className="shrink-0 text-[var(--lsh-brand-red)] transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none"
                          />
                        </summary>
                        <dl className="mt-3 grid gap-4 border-l-2 border-[var(--lsh-rule)] pl-5">
                          {(
                            [
                              [model.labels.purpose, item.purpose],
                              [model.labels.customer, item.customer],
                              [model.labels.arrangement, item.arrangement],
                              [model.labels.status, item.status],
                              [model.labels.retained, item.retained],
                            ] as const
                          ).map(([label, text]) => (
                            <div key={label}>
                              <dt className="text-sm font-medium text-[var(--lsh-charcoal)]">
                                {label}
                              </dt>
                              <dd className="mt-1 text-sm leading-6 text-[var(--lsh-muted)]">
                                {text}
                              </dd>
                            </div>
                          ))}
                        </dl>
                      </details>
                    </StaggerItem>
                  ))}
              </Stagger>
            </div>
          ))}
        </div>
      </Container>
    </section>
  );
}

/** A grouped, plain-anchor index followed by the eight complete pathway records. */
function PathwaysSection() {
  const { kitsHub } = metabolic;
  return (
    <AnchoredSection id="pathways" className="lsh-section">
      <Container>
        <Reveal>
          <SectionHeading
            eyebrow={kitsHub.eyebrow}
            title={kitsHub.title}
            description={kitsHub.intro}
          />
        </Reveal>
        <div className="mt-8 grid gap-8 lg:grid-cols-[0.85fr_1.15fr] lg:gap-12">
          <Reveal className="min-w-0 bg-[var(--lsh-ink)]">
            <MetabolicEditorialVisual visual="pathways" />
          </Reveal>
          <Reveal className="min-w-0">
            <nav aria-label="Supply pathway index" className="grid gap-5">
              {kitsHub.groups.map((group) => (
                <div key={group.key}>
                  <p className="text-sm font-medium text-[var(--lsh-muted)]">{group.title}</p>
                  <ul className="mt-2 grid gap-x-4 border-t border-[var(--lsh-rule)] sm:grid-cols-2">
                    {byGroup(group.key).map((kit) => (
                      <li key={kit.slug} className="border-b border-[var(--lsh-rule)]">
                        <a
                          href={`#${kit.slug}`}
                          className="lsh-action group flex w-full items-center gap-3 py-3 text-sm text-[var(--lsh-charcoal)] transition-colors duration-150 hover:text-[var(--lsh-brand-red)]"
                        >
                          <span className="shrink-0 text-[var(--lsh-brand-red)]">{kit.id}</span>
                          <span>{pathwayLabel(kit.label)}</span>
                          <ArrowDown size={16} aria-hidden="true" className="ml-auto shrink-0" />
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </nav>
          </Reveal>
        </div>
        {kitsHub.groups.map((group) => (
          <div key={group.key} className="mt-10 border-t border-[var(--lsh-rule)] pt-8 lg:mt-12">
            <Reveal>
              <h3 className="text-2xl leading-8 text-[var(--lsh-charcoal)]">{group.title}</h3>
              <p className="mt-2 max-w-3xl text-base leading-7 text-[var(--lsh-muted)]">
                {group.text}
              </p>
            </Reveal>
            <Stagger as="ul" className="mt-6 grid gap-6 lg:grid-cols-2 lg:gap-8">
              {byGroup(group.key).map((kit) => (
                <PathwayCard key={kit.slug} kit={kit} />
              ))}
            </Stagger>
          </div>
        ))}
        <Reveal className="mt-8 border-l-2 border-[var(--lsh-brand-red)] bg-[var(--lsh-warm)] p-5 lg:p-6">
          <h3 className="text-lg leading-7">{kitsHub.example.title}</h3>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-[var(--lsh-muted)]">
            {kitsHub.example.text}
          </p>
        </Reveal>
      </Container>
    </AnchoredSection>
  );
}

/** The fragment, name, status, purpose and audience are never inside a closed disclosure. */
function PathwayCard({ kit }: { kit: KitPathway }) {
  const { kitsHub } = metabolic;
  return (
    <StaggerItem as="li" className="min-w-0 bg-[var(--lsh-warm)]">
      <article
        id={kit.slug}
        className="flex h-full scroll-mt-28 flex-col border-t-2 border-[var(--lsh-rule-strong)] p-5 lg:p-6"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-3 text-sm">
          <span className="font-medium text-[var(--lsh-brand-red)]">{kit.id}</span>
          <span className="text-[var(--lsh-muted)]">{kitsHub.status}</span>
        </div>
        <h4 className="mt-3 text-xl font-medium leading-7 text-[var(--lsh-charcoal)]">
          {pathwayLabel(kit.label)}
        </h4>
        <p className="mt-3 text-base leading-7 text-[var(--lsh-muted)]">{kit.purpose}</p>
        <div className="mt-4">
          <p className="text-sm font-medium text-[var(--lsh-charcoal)]">Who it is for</p>
          <p className="mt-1 text-sm leading-6 text-[var(--lsh-muted)]">{kit.audience}</p>
        </div>
        <details className="lsh-disclosure group mt-5 border-t border-[var(--lsh-rule)]">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 py-3 text-sm font-medium text-[var(--lsh-charcoal)] transition-colors duration-150 hover:text-[var(--lsh-brand-red)] [&::-webkit-details-marker]:hidden">
            {kitsHub.detailLabel}
            <ChevronDown
              size={18}
              aria-hidden="true"
              className="shrink-0 text-[var(--lsh-brand-red)] transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none"
            />
          </summary>
          {/* Roles only: no approved contents, quantities or store configuration exists yet. */}
          <ul className="grid gap-4 border-y border-[var(--lsh-rule)] py-5">
            {kit.roles.map((item) => (
              <li key={item.role} className="flex items-start gap-3">
                <IconBadge icon={iconForTitle(item.role)} size={16} />
                <div className="min-w-0">
                  <h5 className="text-base font-medium leading-6 text-[var(--lsh-charcoal)]">
                    {item.title}
                  </h5>
                  <p className="mt-1 text-sm leading-6 text-[var(--lsh-muted)]">{item.text}</p>
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            <div>
              <h5 className="text-base font-medium leading-6">Compatibility</h5>
              <ul className="mt-2 grid gap-2 text-sm leading-6 text-[var(--lsh-muted)]">
                {kit.compatibility.map((rule) => (
                  <li key={rule} className="lsh-bullet">
                    {rule}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h5 className="text-base font-medium leading-6">Excluded</h5>
              <ul className="mt-2 grid gap-2 text-sm leading-6 text-[var(--lsh-muted)]">
                {kit.exclusions.map((rule) => (
                  <li key={rule} className="lsh-bullet">
                    {rule}
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <div className="mt-5 border-t border-[var(--lsh-rule)] pt-5">
            <h5 className="text-base font-medium leading-6">Browse related store categories</h5>
            <BrowseLinks kit={kit} />
          </div>
          <div className="mt-5 border-t border-[var(--lsh-rule)] pt-5">
            <h5 className="text-base font-medium leading-6">Questions</h5>
            <PathwayQuestions items={kit.faqs} />
          </div>
        </details>
        <a
          href="#pathways"
          className="lsh-action mt-3 inline-flex items-center gap-2 self-start text-sm text-[var(--lsh-muted)] transition-colors duration-150 hover:text-[var(--lsh-brand-red)]"
        >
          <ArrowUp size={16} aria-hidden="true" /> Back to all pathways
        </a>
      </article>
    </StaggerItem>
  );
}

/** Every FAQ answer renders in server HTML and opens without JavaScript. */
function PathwayQuestions({ items }: { items: KitPathway["faqs"] }) {
  return (
    <div className="mt-3 divide-y divide-[var(--lsh-rule)]">
      {items.map((item) => (
        <details key={item.q} className="lsh-disclosure group/faq py-2">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 text-sm font-medium leading-6 text-[var(--lsh-charcoal)] transition-colors duration-150 hover:text-[var(--lsh-brand-red)] [&::-webkit-details-marker]:hidden">
            {item.q}
            <ChevronDown
              size={16}
              aria-hidden="true"
              className="shrink-0 text-[var(--lsh-brand-red)] transition-transform duration-150 group-open/faq:rotate-180 motion-reduce:transition-none"
            />
          </summary>
          <p className="pb-3 pt-2 text-sm leading-6 text-[var(--lsh-muted)]">{item.a}</p>
        </details>
      ))}
    </div>
  );
}

/** Verified store categories, or the existing explanation when there is no listing. */
function BrowseLinks({ kit }: { kit: KitPathway }) {
  if (kit.browse.length === 0) {
    return <p className="mt-2 text-sm leading-6 text-[var(--lsh-muted)]">{kit.browseNote}</p>;
  }
  return (
    <ul className="mt-3 grid gap-1">
      {kit.browse.map((ref) => {
        const record = getBrand(ref.brand);
        const category = getBrandCategory(ref.brand, ref.category);
        return (
          <li key={`${ref.brand}-${ref.category}`}>
            <a
              href={category.url}
              target="_blank"
              rel="noreferrer"
              className="lsh-action inline-flex items-center gap-2 py-2 text-sm leading-6 text-[var(--lsh-charcoal)] underline decoration-[var(--lsh-rule-strong)] underline-offset-4 transition-colors duration-150 hover:text-[var(--lsh-brand-red)]"
            >
              <span>
                {record.name}: {category.label}
              </span>
              <ExternalLink size={14} aria-hidden="true" className="shrink-0" />
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/** Starter equipment and use-driven replenishment, without restoring withdrawn service copy. */
function ReplenishmentSection() {
  const { refills } = metabolic;
  return (
    <AnchoredSection
      id="replenishment"
      className="lsh-section border-y border-[var(--lsh-rule)] bg-[var(--lsh-surface)]"
    >
      <Container>
        <div className="grid gap-8 lg:grid-cols-2 lg:items-center lg:gap-12">
          <Reveal>
            <SectionHeading
              eyebrow={refills.eyebrow}
              title={refills.title}
              description={refills.intro}
            />
            <div className="mt-5">
              <MetabolicReplenishmentRhythm />
            </div>
          </Reveal>
          <Reveal className="min-w-0 bg-[var(--lsh-ink)]">
            <MetabolicEditorialVisual visual="replenishment" />
          </Reveal>
        </div>
        <Reveal className="mt-8 [&_span.lsh-display]:text-sm">
          <SupplyRolesDiagram roles={refills.roles} />
        </Reveal>
      </Container>
    </AnchoredSection>
  );
}

/** Separate clinic, pharmacy and supplier destinations, followed by the planning scope. */
function CollaborationSection() {
  const { collaboration } = metabolic;
  return (
    <AnchoredSection id="collaboration" className="lsh-section">
      <Container>
        <div className="grid gap-8 lg:grid-cols-2 lg:items-center lg:gap-12">
          <Reveal>
            <SectionHeading
              eyebrow={collaboration.eyebrow}
              title={collaboration.title}
              description={collaboration.intro}
            />
            <p className="mt-4 text-sm font-medium text-[var(--lsh-brand-red)]">
              {collaboration.status}
            </p>
          </Reveal>
          <Reveal className="lsh-metabolic-collaboration-stage min-w-0">
            <MetabolicEditorialVisual visual="collaboration" />
            <MetabolicCoordinationGrid />
          </Reveal>
        </div>
        <Stagger as="ul" className="mt-8 grid gap-7 md:grid-cols-3">
          {collaboration.who.items.map((item) => (
            <StaggerItem
              as="li"
              key={item.title}
              className="flex flex-col border-t border-[var(--lsh-rule-strong)] pt-5"
            >
              <h3 className="text-xl leading-7 text-[var(--lsh-charcoal)]">{item.title}</h3>
              <p className="mt-3 text-base leading-7 text-[var(--lsh-muted)]">{item.text}</p>
              <div className="mt-auto pt-4">
                <ActionLink action={item.action as ActionKey} variant="text" />
              </div>
            </StaggerItem>
          ))}
        </Stagger>
        <div className="mt-8 grid gap-6 border-t border-[var(--lsh-rule)] pt-7 lg:grid-cols-[0.8fr_1.2fr] lg:gap-12">
          <Reveal>
            <h3 className="text-xl leading-7">{collaboration.planning.title}</h3>
            <div className="mt-5 flex flex-wrap gap-3">
              {collaboration.actions.map((action, index) => (
                <ActionLink
                  key={action}
                  action={action as ActionKey}
                  variant={index === 0 ? "primary" : "text"}
                />
              ))}
            </div>
          </Reveal>
          <Reveal>
            <ul className="grid gap-3 text-sm leading-6 text-[var(--lsh-muted)] sm:grid-cols-2 sm:gap-x-8">
              {collaboration.planning.items.map((item) => (
                <li key={item} className="lsh-bullet">
                  {item}
                </li>
              ))}
            </ul>
          </Reveal>
        </div>
      </Container>
    </AnchoredSection>
  );
}

/** A compact close with the real enquiry destination and the existing qualification. */
function ClosingBand() {
  const { close, actions } = metabolic.hub;
  const [primary] = actions as readonly ActionKey[];
  return (
    <section className="lsh-section bg-[var(--lsh-charcoal)] text-white">
      <Container className="grid gap-8 lg:grid-cols-2 lg:gap-12">
        <Reveal>
          <SectionHeading tone="onDark" eyebrow={close.eyebrow} title={close.title} />
          <div className="mt-6">{primary ? <ActionLink action={primary} /> : null}</div>
          <p className="mt-3 text-sm leading-6 text-white/75">
            Opens your email application; nothing is submitted on this site.
          </p>
        </Reveal>
        <Reveal>
          <p className="text-base leading-7 text-white/85">{close.text}</p>
          <ul className="mt-4 grid gap-3 text-sm leading-6 text-white/85">
            {close.bring.map((item) => (
              <li key={item} className="lsh-bullet">
                {item}
              </li>
            ))}
          </ul>
          <p className="mt-5 border-t border-white/20 pt-5 text-sm leading-6 text-white/75">
            {close.qualification}
          </p>
        </Reveal>
      </Container>
    </section>
  );
}

/** Existing clinical boundaries, stated once at the end. */
function BoundariesBand() {
  const { boundaries } = metabolic;
  return (
    <section className="border-t border-[var(--lsh-rule)] py-8">
      <Container className="grid gap-5 lg:grid-cols-[0.6fr_1.2fr_1.2fr] lg:gap-8">
        <div className="flex items-start gap-3">
          <IconBadge icon="shield" />
          <h2 className="text-lg leading-7">Essential information</h2>
        </div>
        <p className="text-sm leading-6 text-[var(--lsh-charcoal)]">{boundaries.clinical}</p>
        <p className="text-sm leading-6 text-[var(--lsh-muted)]">{boundaries.guidance}</p>
      </Container>
    </section>
  );
}
