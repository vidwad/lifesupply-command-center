import Image from "next/image";
import { ChevronDown, ExternalLink } from "lucide-react";

import { ActionLink } from "@/components/public-site/action-link";
import { CategoryExplorer, type ExplorerItem } from "@/components/public-site/category-explorer";
import { GraphicBackdrop } from "@/components/public-site/graphic-backdrop";
import { LifeSupplyLayout } from "@/components/public-site/lifesupply-layout";
import {
  Container,
  Eyebrow,
  PrimaryAction,
  PublicHero,
  SecondaryAction,
  SectionHeading,
} from "@/components/public-site/lifesupply-primitives";
import { Reveal, Stagger, StaggerItem } from "@/components/public-site/motion";
import { AnchoredSection } from "@/components/public-site/on-this-page";
import { PortalConcept } from "@/components/public-site/portal-concept";
import { SectionNav } from "@/components/public-site/section-nav";
import { SupplierProcess } from "@/components/public-site/supplier-process";
import type { ActionKey } from "@/lib/public-site/actions";
import {
  OPERATING_BRANDS,
  brandGeography,
  getBrand,
  getBrandCategory,
  type BrandRecord,
  type OperatingBrandKey,
} from "@/lib/public-site/brands";
import { BRAND_GRAPHICS, getGraphic } from "@/lib/public-site/graphics";
import { LIFE_SUPPLY_CONTENT } from "@/lib/public-site/lifesupply-content";
import { measurementAttributes } from "@/lib/public-site/measurement";

const STORE_KEYS: readonly OperatingBrandKey[] = ["lifesupply", "wellmart", "balkowitsch"];
const STORE_ANCHORS: Record<OperatingBrandKey, string> = {
  clinics: "clinic-solutions",
  lifesupply: "lifesupply",
  wellmart: "wellmart-medical",
  balkowitsch: "balkowitsch",
};
const SHOP_ACTIONS: Record<OperatingBrandKey, ActionKey> = {
  clinics: "shop_clinics",
  lifesupply: "shop_lifesupply",
  wellmart: "shop_wellmart",
  balkowitsch: "shop_balkowitsch",
};

/** A store owns its own ordering, currency, accounts and support. */
export function StoreProfile({ record }: { record: BrandRecord }) {
  const profile = record.profile;
  if (!profile) return null;
  const key = record.key as OperatingBrandKey;
  // Use product illustration, not the synthetic warehouse employee image.
  const picture =
    record.key === "balkowitsch"
      ? getGraphic("balkowitschProducts")
      : getGraphic(BRAND_GRAPHICS[key]);
  return (
    <article id={STORE_ANCHORS[key]} className="flex h-full scroll-mt-44 flex-col">
      <figure className="relative aspect-[3/2] overflow-hidden bg-[var(--lsh-charcoal)]">
        <Image
          src={picture.src}
          alt={picture.alt}
          fill
          sizes="(min-width: 1024px) 400px, (min-width: 768px) 33vw, 100vw"
          style={{ objectPosition: picture.position ?? "50% 50%" }}
          className="object-cover"
        />
      </figure>
      <p className="mt-5 text-xs font-medium text-[var(--lsh-brand-red)]">
        {brandGeography(record)}
      </p>
      <h3 className="mt-2 text-2xl leading-8">{record.name}</h3>
      <p className="mt-3 text-base leading-7">{profile.positioning}</p>
      {profile.description.map((paragraph) => (
        <p key={paragraph} className="mt-3 text-sm leading-6 text-[var(--lsh-muted)]">
          {paragraph}
        </p>
      ))}
      <div className="mt-auto pt-6">
        <ActionLink action={SHOP_ACTIONS[key]}>{profile.shopLabel}</ActionLink>
        {record.supportUrl ? (
          <a
            {...measurementAttributes("brand_destination_click", { brand: record.key })}
            href={record.supportUrl}
            target="_blank"
            rel="noreferrer"
            className="mt-3 inline-flex min-h-11 items-center gap-2 text-sm text-[var(--lsh-muted)] underline decoration-[var(--lsh-rule-strong)] underline-offset-4 hover:text-[var(--lsh-brand-red)]"
          >
            {profile.supportLabel} <ExternalLink size={14} aria-hidden="true" />
          </a>
        ) : null}
      </div>
    </article>
  );
}

/** Five primary jobs, retaining all historical fragments as visible targets. */
export function MedicalSupplySolutionsPage() {
  const { hub } = LIFE_SUPPLY_CONTENT.businesses;
  const stores = OPERATING_BRANDS.filter((record) =>
    STORE_KEYS.includes(record.key as OperatingBrandKey),
  );
  const explorerItems: ExplorerItem[] = hub.categories.items.map((item) => ({
    slug: item.slug,
    title: item.title,
    description: item.description,
    groups: item.groups,
    picture: getGraphic(item.graphic),
    stores: item.stores.map((entry) => {
      const record = getBrand(entry.brand);
      return {
        key: record.key,
        name: record.name,
        geography: brandGeography(record),
        links: entry.categories.map((label) => {
          const category = getBrandCategory(entry.brand, label);
          return { label: category.displayLabel ?? category.label, url: category.url };
        }),
      };
    }),
  }));

  return (
    <LifeSupplyLayout>
      <PublicHero
        eyebrow={hub.eyebrow}
        title={hub.title}
        description={hub.description}
        media={<GraphicBackdrop graphic="suppliesFlatlay" position="80% 50%" />}
        actions={
          <>
            <PrimaryAction href="#categories">{hub.actions.categories}</PrimaryAction>
            <SecondaryAction href="#stores" tone="onDark">
              {hub.actions.stores}
            </SecondaryAction>
          </>
        }
      />
      <SectionNav items={hub.sections} />

      <AnchoredSection id="categories" offset="sectionNav" className="lsh-section">
        <Container>
          <Reveal>
            <SectionHeading
              eyebrow={hub.categories.eyebrow}
              title={hub.categories.title}
              description={hub.categories.intro}
            />
          </Reveal>
          <div className="mt-10">
            <CategoryExplorer
              items={explorerItems}
              filters={hub.categories.filters}
              filterLabel={hub.categories.filterLabel}
              storesLabel={hub.categories.storesLabel}
              countLabel={hub.categories.countLabel}
              imageNote={hub.categories.imageNote}
            />
          </div>
        </Container>
      </AnchoredSection>

      <AnchoredSection
        id="stores"
        offset="sectionNav"
        className="lsh-section border-y border-[var(--lsh-rule)] bg-[var(--lsh-warm)]"
      >
        <Container>
          <Reveal>
            <SectionHeading
              eyebrow={hub.stores.eyebrow}
              title={hub.stores.title}
              description={hub.stores.intro}
            />
          </Reveal>
          <Stagger as="ul" className="mt-10 grid gap-10 md:grid-cols-3 md:gap-8">
            {stores.map((record) => (
              <StaggerItem as="li" key={record.key}>
                <StoreProfile record={record} />
              </StaggerItem>
            ))}
          </Stagger>
          <div
            id="ordering-support"
            className="mt-10 scroll-mt-44 border-t border-[var(--lsh-rule)] pt-7"
          >
            <h3 className="text-xl leading-7">{hub.ordering.title}</h3>
            <p className="mt-3 text-sm leading-6 text-[var(--lsh-muted)]">{hub.ordering.intro}</p>
            <div className="mt-4 divide-y divide-[var(--lsh-rule)]">
              {hub.ordering.disclosures.map((item) => (
                <details key={item.question} className="lsh-disclosure group py-3">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-5 text-base leading-7">
                    {item.question}
                    <ChevronDown
                      size={18}
                      aria-hidden="true"
                      className="shrink-0 text-[var(--lsh-brand-red)] group-open:rotate-180"
                    />
                  </summary>
                  <p className="mt-2 max-w-3xl text-sm leading-6 text-[var(--lsh-muted)]">
                    {item.answer}
                  </p>
                </details>
              ))}
            </div>
          </div>
        </Container>
      </AnchoredSection>

      <AnchoredSection id="customers" offset="sectionNav" className="lsh-section">
        <Container>
          <Reveal>
            <SectionHeading eyebrow={hub.customers.eyebrow} title={hub.customers.title} />
          </Reveal>
          <ul className="mt-8 grid gap-8 md:grid-cols-2">
            {hub.customers.panels.map((panel) => (
              <li key={panel.key} className="border-t border-[var(--lsh-rule)] pt-5">
                <h3 className="text-xl leading-7">{panel.eyebrow}</h3>
                <p className="mt-3 text-base leading-7 text-[var(--lsh-muted)]">{panel.needs}</p>
                <p className="mt-3 text-sm leading-6 text-[var(--lsh-muted)]">
                  {panel.proposition}
                </p>
                <a
                  href={panel.href}
                  className="lsh-action mt-3 inline-flex items-center gap-2 text-sm text-[var(--lsh-brand-red)]"
                >
                  {panel.actionLabel}
                  <span aria-hidden="true">↓</span>
                </a>
              </li>
            ))}
          </ul>
        </Container>
      </AnchoredSection>

      <AnchoredSection
        id="professional-buyers"
        offset="sectionNav"
        className="lsh-section border-y border-[var(--lsh-rule)] bg-[var(--lsh-warm)]"
      >
        <Container className="grid gap-8 lg:grid-cols-2 lg:gap-16">
          <Reveal>
            <SectionHeading
              eyebrow={hub.professional.eyebrow}
              title={hub.professional.title}
              description={hub.professional.paragraphs}
            />
            <div className="mt-6 flex flex-wrap gap-3">
              <ActionLink action={hub.professional.action as ActionKey}>
                {hub.professional.actionLabel}
              </ActionLink>
              <ActionLink action={hub.professional.supportingAction as ActionKey} variant="text">
                {hub.professional.supportingLabel}
              </ActionLink>
            </div>
            <p className="mt-3 text-xs leading-6 text-[var(--lsh-muted)]">
              {hub.professional.emailNote}
            </p>
            <p className="mt-4 text-sm leading-6 text-[var(--lsh-muted)]">
              {hub.professional.note}
            </p>
          </Reveal>
          <div className="border-l-2 border-[var(--lsh-rule)] pl-6">
            <h3 className="text-xl leading-7">{hub.professional.checklistTitle}</h3>
            <ol className="mt-4 list-decimal space-y-3 pl-5 text-base leading-7 text-[var(--lsh-muted)]">
              {hub.professional.checklist.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ol>
          </div>
        </Container>
      </AnchoredSection>

      <AnchoredSection id="technology" offset="sectionNav" className="lsh-section">
        <Container>
          <Reveal>
            <SectionHeading eyebrow={hub.technology.eyebrow} title={hub.technology.title} />
          </Reveal>
          <p className="mt-5 max-w-3xl border-l-2 border-[var(--lsh-brand-red)] pl-5 text-base leading-7 text-[var(--lsh-muted)]">
            {hub.status.text}
          </p>
          <p className="mt-5 max-w-3xl text-base leading-7 text-[var(--lsh-muted)]">
            {hub.technology.paragraphs[0]}
          </p>
          <details className="lsh-disclosure group mt-6 border-y border-[var(--lsh-rule)] py-4">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-5 text-lg font-medium">
              {hub.professional.capabilitiesTitle}
              <ChevronDown
                size={18}
                aria-hidden="true"
                className="shrink-0 text-[var(--lsh-brand-red)] group-open:rotate-180"
              />
            </summary>
            <ul className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {hub.professional.capabilities.map((row) => (
                <li key={row.name}>
                  <h3 className="text-base font-medium">{row.name}</h3>
                  <p className="mt-2 text-sm leading-6 text-[var(--lsh-muted)]">{row.value}</p>
                </li>
              ))}
              {hub.technology.capabilities.map((row) => (
                <li key={row.name}>
                  <h3 className="text-base font-medium">{row.name}</h3>
                  <p className="mt-2 text-sm leading-6 text-[var(--lsh-muted)]">{row.what}</p>
                </li>
              ))}
            </ul>
            <p className="mt-5 text-sm leading-6 text-[var(--lsh-muted)]">
              {hub.professional.capabilitiesNote}
            </p>
            <p className="mt-3 text-sm leading-6 text-[var(--lsh-muted)]">
              {hub.technology.paragraphs[1]}
            </p>
          </details>

          <div id="portals" className="mt-8 scroll-mt-44">
            <h3 className="text-2xl leading-8">{hub.portal.title}</h3>
            <p className="mt-3 max-w-3xl text-base leading-7 text-[var(--lsh-muted)]">
              {hub.portal.paragraphs[0]}
            </p>
            <details className="lsh-disclosure group mt-5 border-y border-[var(--lsh-rule)] py-4">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-5 text-lg font-medium">
                Explore the illustrative portal concept
                <ChevronDown
                  size={18}
                  aria-hidden="true"
                  className="shrink-0 text-[var(--lsh-brand-red)] group-open:rotate-180"
                />
              </summary>
              <div className="mt-5">
                <PortalConcept
                  label={hub.portal.concept.label}
                  note={hub.portal.concept.note}
                  viewsLabel={hub.portal.concept.viewsLabel}
                  views={hub.portal.concept.views}
                />
              </div>
              <p className="mt-5 max-w-3xl text-sm leading-6 text-[var(--lsh-muted)]">
                {hub.portal.distinction}
              </p>
            </details>
            <div className="mt-5">
              <ActionLink action={hub.portal.action as ActionKey} variant="text">
                {hub.portal.actionLabel}
              </ActionLink>
            </div>
          </div>
        </Container>
      </AnchoredSection>

      <AnchoredSection
        id="foundation"
        offset="sectionNav"
        className="border-y border-[var(--lsh-rule)] bg-[var(--lsh-warm)] py-8"
      >
        <Container className="grid gap-6 lg:grid-cols-2 lg:gap-16">
          <div>
            <Eyebrow>{hub.foundation.eyebrow}</Eyebrow>
            <h2 className="mt-3 text-xl leading-7">{hub.foundation.title}</h2>
            <p className="mt-3 text-sm leading-6 text-[var(--lsh-muted)]">
              {hub.foundation.paragraphs[0]}
            </p>
            <ActionLink action="about_group" variant="text" className="mt-3" />
          </div>
          <div id="market" className="scroll-mt-44">
            <Eyebrow>{hub.market.eyebrow}</Eyebrow>
            <h2 className="mt-3 text-xl leading-7">{hub.market.title}</h2>
            <p className="mt-3 text-sm leading-6 text-[var(--lsh-muted)]">
              {hub.market.paragraphs[0]}
            </p>
            <ActionLink action="market_context_section" variant="text" className="mt-3" />
          </div>
        </Container>
      </AnchoredSection>

      <AnchoredSection id="suppliers" offset="sectionNav" className="lsh-section">
        <Container className="grid gap-8 lg:grid-cols-2 lg:gap-16">
          <Reveal>
            <SectionHeading
              eyebrow={hub.suppliers.eyebrow}
              title={hub.suppliers.title}
              description={hub.suppliers.paragraphs}
            />
            <div className="mt-5">
              <ActionLink action={hub.suppliers.action as ActionKey}>
                {hub.suppliers.actionLabel}
              </ActionLink>
            </div>
            <p className="mt-3 text-xs leading-6 text-[var(--lsh-muted)]">
              {hub.professional.emailNote}
            </p>
            <p className="mt-3 text-sm leading-6 text-[var(--lsh-muted)]">{hub.suppliers.note}</p>
          </Reveal>
          <div>
            <SupplierProcess title={hub.suppliers.processTitle} steps={hub.suppliers.process} />
            <details className="lsh-disclosure group mt-6 border-t border-[var(--lsh-rule)] pt-4">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-5 font-medium">
                {hub.suppliers.requirementsTitle}
                <ChevronDown
                  size={18}
                  aria-hidden="true"
                  className="shrink-0 text-[var(--lsh-brand-red)] group-open:rotate-180"
                />
              </summary>
              <dl className="mt-5 grid gap-5 sm:grid-cols-2">
                {hub.suppliers.requirements.map((item) => (
                  <div key={item.title}>
                    <dt className="font-medium">{item.title}</dt>
                    <dd className="mt-2 text-sm leading-6 text-[var(--lsh-muted)]">{item.text}</dd>
                  </div>
                ))}
              </dl>
            </details>
          </div>
        </Container>
      </AnchoredSection>

      <section className="bg-[var(--lsh-charcoal)] py-10 text-white">
        <Container className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-2xl leading-8">{hub.closing.title}</h2>
            <p className="mt-3 max-w-xl text-base leading-7 text-white/75">{hub.closing.text}</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <PrimaryAction href={hub.closing.shopHref}>{hub.closing.shopLabel}</PrimaryAction>
            <ActionLink action={hub.closing.purchasingAction as ActionKey} variant="onDark">
              {hub.closing.purchasingLabel}
            </ActionLink>
          </div>
        </Container>
      </section>
    </LifeSupplyLayout>
  );
}
