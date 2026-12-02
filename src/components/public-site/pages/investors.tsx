import Image from "next/image";
import { ArrowRight, ChevronDown, Mail, Phone } from "lucide-react";

import { ActionLink } from "@/components/public-site/action-link";
import { DemographicChart } from "@/components/public-site/demographic-chart";
import { DevelopmentDiagram } from "@/components/public-site/development-diagram";
import { GraphicBackdrop } from "@/components/public-site/graphic-backdrop";
import { LifeSupplyLayout } from "@/components/public-site/lifesupply-layout";
import {
  Container,
  PrimaryAction,
  PublicHero,
  SectionHeading,
} from "@/components/public-site/lifesupply-primitives";
import { GrowBar, Reveal, Stagger, StaggerItem } from "@/components/public-site/motion";
import { AnchoredSection } from "@/components/public-site/on-this-page";
import { GraphicBand } from "@/components/public-site/sections";
import type { ActionKey } from "@/lib/public-site/actions";
import { investorRelations } from "@/lib/public-site/content/investors";
import { getGraphic } from "@/lib/public-site/graphics";
import { measurementAttributes } from "@/lib/public-site/measurement";
import { publishedDocumentUrl, type Published } from "@/lib/public-site/published";
import type { PublishedDocumentDto } from "@/server/public-web/contracts";

const telHref = (phone: string) => `tel:${phone.replace(/[^+\d]/g, "")}`;

// Five primary decisions; every other registered section remains a visible anchor.
const INVESTOR_NAV = investorRelations.sections.filter((section) =>
  ["#business", "#financial-information", "#growth-strategy", "#materials", "#contact"].includes(
    section.href,
  ),
);

const DISCLOSURE_SUMMARY =
  "flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 text-base font-medium leading-7";

/** Business availability stays beside the activity it qualifies, and wraps on phones. */
function StatusTag({ status }: { status: string }) {
  const operating = status === "Operating";
  return (
    <span
      className={`inline-flex max-w-full border px-3 py-1 text-left text-sm font-medium leading-5 ${
        operating
          ? "border-[var(--lsh-rule-strong)] text-[var(--lsh-charcoal)]"
          : "border-[var(--lsh-brand-red)] text-[var(--lsh-brand-red)]"
      }`}
    >
      {status}
    </span>
  );
}

/** Only the governed public read model can supply an actual download. */
function PublishedDocuments({ published }: { published: Published<PublishedDocumentDto[]> }) {
  const copy = investorRelations.materials.published;
  if (published.ok && published.data.length === 0) return null;
  return (
    <Reveal className="mt-10 border-t border-[var(--lsh-rule-strong)] pt-7">
      <h3 className="text-xl leading-7">{copy.title}</h3>
      {!published.ok ? (
        <p
          role="status"
          className="mt-4 border-l-2 border-[var(--lsh-brand-red)] pl-4 text-sm leading-6 text-[var(--lsh-muted)]"
        >
          {copy.unavailable}
        </p>
      ) : (
        <ul className="mt-6 grid gap-6 md:grid-cols-2">
          {published.data.map((doc) => (
            <li key={doc.id} className="border-t border-[var(--lsh-rule)] pt-5">
              <p className="text-sm font-medium text-[var(--lsh-brand-red)]">
                {doc.documentType.replace("_", " ")}
                {doc.periodLabel ? ` · ${doc.periodLabel}` : ""}
              </p>
              <h4 className="mt-2 text-xl leading-7">{doc.title}</h4>
              {doc.disclosureText ? (
                <p className="mt-3 text-sm leading-6 text-[var(--lsh-muted)]">
                  {doc.disclosureText}
                </p>
              ) : null}
              <p className="mt-4">
                {doc.downloadPath ? (
                  <a
                    {...measurementAttributes("public_document_download", {
                      documentType: doc.documentType,
                    })}
                    href={publishedDocumentUrl(doc.downloadPath)}
                    className="lsh-action inline-flex items-center gap-2 border border-[var(--lsh-rule-strong)] px-5 py-3 text-sm transition-colors hover:border-black hover:bg-black hover:text-white"
                  >
                    {copy.download} <ArrowRight size={16} aria-hidden="true" />
                  </a>
                ) : (
                  <span className="text-sm text-[var(--lsh-muted)]">On request</span>
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Reveal>
  );
}

/**
 * One investor page, with its ten existing registered anchors in their original order.
 * Core business, status and actions stay visible; secondary detail uses native disclosures.
 * No financial figures, private files or implied development progress are introduced.
 */
export function InvestorRelationsPage({
  documents,
}: {
  documents: Published<PublishedDocumentDto[]>;
}) {
  const ir = investorRelations;
  return (
    <LifeSupplyLayout>
      <PublicHero
        media={<GraphicBackdrop graphic="boardroom" position="70% 50%" />}
        eyebrow={ir.eyebrow}
        title={ir.title}
        description={ir.description[0]}
        actions={
          <>
            <PrimaryAction href="#business">Explore the business</PrimaryAction>
            <ActionLink action="investor_materials_section" variant="onDark">
              View investor materials
            </ActionLink>
          </>
        }
      />

      <nav
        aria-label="On this page"
        className="border-y border-[var(--lsh-rule)] bg-[var(--lsh-paper)] py-3 transition-[top] duration-150 motion-reduce:transition-none lg:sticky lg:top-[var(--lsh-header-offset,4.5rem)] lg:z-40"
      >
        <Container className="flex flex-col gap-2 lg:flex-row lg:items-center lg:gap-8">
          <span className="shrink-0 text-sm font-medium text-[var(--lsh-brand-red)]">
            On this page
          </span>
          <ul className="flex flex-wrap gap-x-6 gap-y-1">
            {INVESTOR_NAV.map((section) => (
              <li key={section.href}>
                <a
                  href={section.href}
                  className="lsh-action inline-flex items-center text-sm text-[var(--lsh-muted)] underline decoration-[var(--lsh-rule-strong)] underline-offset-4 transition-colors hover:text-[var(--lsh-brand-red)] hover:decoration-[var(--lsh-brand-red)]"
                >
                  {section.label}
                </a>
              </li>
            ))}
          </ul>
        </Container>
      </nav>

      <AnchoredSection id="business" offset="sectionNav" className="lsh-section">
        <Container>
          <Reveal>
            <SectionHeading
              eyebrow={ir.business.eyebrow}
              title={ir.business.title}
              description={ir.business.intro}
            />
          </Reveal>
          <Stagger as="ul" className="mt-9 grid gap-8 md:grid-cols-3">
            {ir.business.items.map((item) => (
              <StaggerItem
                key={item.title}
                as="li"
                className="border-t-2 border-[var(--lsh-brand-red)] pt-5"
              >
                <StatusTag status={item.status} />
                <figure className="relative my-5 aspect-square w-full max-w-48 overflow-hidden bg-[var(--lsh-surface)]">
                  <Image
                    src={getGraphic(item.graphic).src}
                    alt={getGraphic(item.graphic).alt}
                    fill
                    sizes="192px"
                    className="object-contain p-4"
                  />
                </figure>
                <h3 className="text-xl leading-7">{item.title}</h3>
                <p className="mt-3 text-base leading-7 text-[var(--lsh-muted)]">{item.text}</p>
              </StaggerItem>
            ))}
          </Stagger>
          <Reveal className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-[var(--lsh-rule)] pt-6">
            {ir.business.links.map((link, index) => (
              <ActionLink
                key={link.action}
                action={link.action as ActionKey}
                variant={index === 0 ? "primary" : "onLight"}
              >
                {link.label}
              </ActionLink>
            ))}
            <a
              href="#market-demand"
              className="lsh-action inline-flex items-center gap-2 text-sm text-[var(--lsh-brand-red)] transition-colors hover:text-[var(--lsh-red-hover)]"
            >
              Market demand <ArrowRight size={16} aria-hidden="true" />
            </a>
          </Reveal>
        </Container>
      </AnchoredSection>

      <AnchoredSection
        id="market-demand"
        offset="sectionNav"
        className="lsh-section bg-[var(--lsh-ink)] text-white"
      >
        <Container className="grid gap-8 lg:grid-cols-[0.75fr_1.25fr] lg:gap-12">
          <Reveal>
            <SectionHeading
              tone="onDark"
              eyebrow={ir.market.eyebrow}
              title={ir.market.title}
              description={ir.market.paragraphs}
            />
          </Reveal>
          <Reveal className="min-w-0 [&_dt]:text-sm [&_ul]:text-sm">
            <DemographicChart data={ir.market.chart} />
          </Reveal>
        </Container>
      </AnchoredSection>

      <AnchoredSection
        id="financial-information"
        offset="sectionNav"
        className="lsh-section border-b border-[var(--lsh-rule)] bg-[var(--lsh-surface)]"
      >
        <Container className="grid gap-8 lg:grid-cols-[1.3fr_0.7fr] lg:items-center lg:gap-12">
          <Reveal>
            <SectionHeading
              eyebrow={ir.financials.eyebrow}
              title={ir.financials.title}
              description={ir.financials.text}
            />
            <div className="mt-6">
              <ActionLink action={ir.financials.action as ActionKey}>
                {ir.financials.actionLabel}
              </ActionLink>
            </div>
            <p className="mt-3 max-w-xl text-sm leading-6 text-[var(--lsh-muted)]">
              Email actions open your email application; no request is submitted on this website.
            </p>
          </Reveal>
          <Reveal>
            <figure className="relative mx-auto aspect-[2/3] w-full max-w-56 overflow-hidden lg:justify-self-end">
              <Image
                src={getGraphic(ir.financials.graphic).src}
                alt={getGraphic(ir.financials.graphic).alt}
                fill
                sizes="224px"
                className="object-contain mix-blend-multiply"
              />
            </figure>
          </Reveal>
        </Container>
      </AnchoredSection>

      <GraphicBand
        graphic={ir.bands.foundation.graphic}
        eyebrow={ir.bands.foundation.eyebrow}
        statement={ir.bands.foundation.statement}
      />

      <AnchoredSection id="business-model" offset="sectionNav" className="lsh-section">
        <Container>
          <Reveal>
            <SectionHeading
              eyebrow={ir.model.eyebrow}
              title={ir.model.title}
              description="Product sales and clinic projects are the operating base. Professional purchasing and proposed supply services extend that model, with their status stated below."
            />
          </Reveal>
          <Reveal className="mt-8">
            <ul className="divide-y divide-[var(--lsh-rule)] border-y border-[var(--lsh-rule-strong)] md:hidden">
              {ir.model.rows.map((row) => (
                <li key={row.activity} className="py-5">
                  <h3 className="text-lg leading-7">{row.activity}</h3>
                  <div className="mt-3">
                    <StatusTag status={row.status} />
                  </div>
                  <p className="mt-3 text-sm leading-6 text-[var(--lsh-muted)]">{row.role}</p>
                </li>
              ))}
            </ul>
            <div className="hidden md:block">
              <table className="w-full border-collapse text-left text-sm leading-6">
                <caption className="sr-only">{ir.model.title}</caption>
                <thead>
                  <tr className="text-[var(--lsh-muted)]">
                    <th scope="col" className="border-b border-[var(--lsh-rule-strong)] py-3 pr-6">
                      {ir.model.labels.activity}
                    </th>
                    <th scope="col" className="border-b border-[var(--lsh-rule-strong)] py-3 pr-6">
                      {ir.model.labels.role}
                    </th>
                    <th scope="col" className="border-b border-[var(--lsh-rule-strong)] py-3">
                      {ir.model.labels.status}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {ir.model.rows.map((row) => (
                    <tr key={row.activity} className="align-top">
                      <th
                        scope="row"
                        className="w-1/4 border-b border-[var(--lsh-rule)] py-5 pr-6 text-base font-medium leading-7"
                      >
                        {row.activity}
                      </th>
                      <td className="border-b border-[var(--lsh-rule)] py-5 pr-6 text-[var(--lsh-muted)]">
                        {row.role}
                      </td>
                      <td className="w-1/4 border-b border-[var(--lsh-rule)] py-5">
                        <StatusTag status={row.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-6 max-w-4xl border-l-2 border-[var(--lsh-rule-strong)] pl-5 text-sm leading-6 text-[var(--lsh-muted)]">
              {ir.model.note}
            </p>
          </Reveal>
        </Container>
      </AnchoredSection>

      <AnchoredSection
        id="growth-strategy"
        offset="sectionNav"
        className="lsh-section border-y border-[var(--lsh-rule)] bg-[var(--lsh-surface)]"
      >
        <Container>
          <Reveal>
            <SectionHeading
              eyebrow={ir.growth.eyebrow}
              title={ir.growth.title}
              description={ir.growth.intro}
            />
          </Reveal>
          <Stagger
            as="ol"
            className="mt-8 divide-y divide-[var(--lsh-rule-strong)] border-y border-[var(--lsh-rule-strong)]"
          >
            {ir.growth.priorities.map((priority) => (
              <StaggerItem
                key={priority.index}
                as="li"
                className="grid gap-4 py-7 lg:grid-cols-[3rem_1fr] lg:gap-8"
              >
                <span
                  aria-hidden="true"
                  className="text-2xl font-medium leading-8 text-[var(--lsh-brand-red)]"
                >
                  {priority.index}
                </span>
                <div>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <h3 className="max-w-2xl text-2xl leading-8">{priority.title}</h3>
                    <StatusTag status={priority.status} />
                  </div>
                  <p className="mt-4 max-w-3xl text-base leading-7 text-[var(--lsh-muted)]">
                    {priority.text}
                  </p>
                  {priority.points.length > 0 || "secondary" in priority ? (
                    <details className="lsh-disclosure group mt-4 max-w-3xl border-t border-[var(--lsh-rule)] pt-2">
                      <summary className={DISCLOSURE_SUMMARY}>
                        Explore this priority
                        <ChevronDown
                          size={18}
                          aria-hidden="true"
                          className="shrink-0 text-[var(--lsh-brand-red)] transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none"
                        />
                      </summary>
                      {"secondary" in priority ? (
                        <p className="mt-3 text-base leading-7 text-[var(--lsh-muted)]">
                          {priority.secondary}
                        </p>
                      ) : null}
                      {priority.points.length > 0 ? (
                        <ul className="mt-3 grid gap-x-8 gap-y-2 text-sm leading-6 sm:grid-cols-2">
                          {priority.points.map((point) => (
                            <li key={point} className="lsh-bullet">
                              {point}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </details>
                  ) : null}
                  <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2">
                    {"link" in priority ? (
                      <ActionLink action={priority.link.action as ActionKey} variant="text">
                        {priority.link.label}
                      </ActionLink>
                    ) : null}
                    {"links" in priority
                      ? priority.links.map((link) => (
                          <ActionLink
                            key={link.action}
                            action={link.action as ActionKey}
                            variant="text"
                          >
                            {link.label}
                          </ActionLink>
                        ))
                      : null}
                  </div>
                </div>
              </StaggerItem>
            ))}
          </Stagger>
          <Reveal pace="graphic" className="mt-10">
            <details
              open
              className="lsh-disclosure group border-y border-[var(--lsh-rule-strong)] py-4"
            >
              <summary className="min-h-11 cursor-pointer list-none">
                <h3 className="flex items-center justify-between gap-4 text-xl leading-7">
                  <span>
                    {ir.growth.technology.title}
                    <span className="mt-2 block text-sm text-[var(--lsh-brand-red)]">
                      In development
                    </span>
                  </span>
                  <ChevronDown
                    size={18}
                    aria-hidden="true"
                    className="shrink-0 text-[var(--lsh-brand-red)] transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none"
                  />
                </h3>
              </summary>
              <DevelopmentDiagram steps={ir.growth.technology.steps} />
            </details>
          </Reveal>
        </Container>
      </AnchoredSection>

      <AnchoredSection id="execution" offset="sectionNav" className="lsh-section">
        <Container>
          <Reveal>
            <SectionHeading
              eyebrow={ir.execution.eyebrow}
              title={ir.execution.title}
              description={ir.execution.intro}
            />
          </Reveal>
          <Stagger
            as="ol"
            pace="graphic"
            sequence="execution"
            className="relative mt-10 grid gap-9 lg:grid-cols-4 lg:gap-8"
          >
            {ir.execution.phases.map((phase, index) => (
              <StaggerItem
                key={phase.index}
                as="li"
                pace="graphic"
                className="relative pl-20 lg:pl-0"
              >
                {index < ir.execution.phases.length - 1 ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="absolute bottom-[-2.25rem] left-7 top-7 w-px bg-[var(--lsh-rule-strong)] lg:hidden"
                    />
                    <span
                      data-sequence-connector
                      aria-hidden="true"
                      className="absolute left-7 top-7 hidden h-px w-[calc(100%+2rem)] bg-[var(--lsh-rule-strong)] lg:block"
                    >
                      <GrowBar
                        width="100%"
                        delay={index * 0.18}
                        className="absolute inset-0 block h-px bg-[var(--lsh-brand-red)]"
                      />
                    </span>
                  </>
                ) : null}
                <span
                  aria-hidden="true"
                  className="absolute left-0 top-0 z-10 flex h-14 w-14 items-center justify-center rounded-full border border-[var(--lsh-brand-red)] bg-[var(--lsh-paper)] text-lg font-medium text-[var(--lsh-brand-red)] lg:relative"
                >
                  {phase.index}
                </span>
                <div className="flex flex-wrap items-center justify-between gap-3 lg:mt-6">
                  <StatusTag status={ir.execution.statusLabel} />
                </div>
                <h3 className="mt-4 text-2xl leading-8">{phase.title}</h3>
                <p className="mt-3 text-sm leading-6 text-[var(--lsh-muted)]">
                  <span className="mb-1 block font-medium text-[var(--lsh-charcoal)]">
                    {ir.execution.labels.purpose}
                  </span>
                  {phase.purpose}
                </p>
                <div className="mt-5 border-l-2 border-[var(--lsh-brand-red)] bg-[var(--lsh-warm)] p-4">
                  <p className="text-sm font-medium">{ir.execution.labels.evidence}</p>
                  <p className="mt-2 text-sm leading-6 text-[var(--lsh-muted)]">{phase.evidence}</p>
                </div>
              </StaggerItem>
            ))}
          </Stagger>
        </Container>
      </AnchoredSection>

      <AnchoredSection
        id="advanced-therapeutics"
        offset="sectionNav"
        className="lsh-section border-y border-[var(--lsh-rule)] bg-[var(--lsh-surface)]"
      >
        <Container className="grid gap-8 lg:grid-cols-[0.8fr_1.2fr] lg:gap-12">
          <Reveal>
            <SectionHeading
              eyebrow={ir.longerTerm.eyebrow}
              title={ir.longerTerm.title}
              description={ir.longerTerm.intro}
            />
            <p className="mt-5 border-l-2 border-[var(--lsh-brand-red)] pl-5 text-sm leading-6">
              {ir.longerTerm.statement}
            </p>
          </Reveal>
          <Stagger
            as="ul"
            className="divide-y divide-[var(--lsh-rule-strong)] border-y border-[var(--lsh-rule-strong)]"
          >
            {ir.longerTerm.options.map((option) => (
              <StaggerItem key={option.title} as="li" className="py-4">
                <details className="lsh-disclosure group">
                  <summary className="min-h-11 cursor-pointer list-none">
                    <h3 className="flex items-center justify-between gap-4 text-xl leading-7">
                      <span>
                        {option.title}
                        <span className="mt-2 block text-sm font-medium text-[var(--lsh-brand-red)]">
                          {option.status}
                        </span>
                      </span>
                      <ChevronDown
                        size={18}
                        aria-hidden="true"
                        className="shrink-0 text-[var(--lsh-brand-red)] transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none"
                      />
                    </h3>
                  </summary>
                  <dl className="mt-4 grid gap-4 text-sm leading-6 sm:grid-cols-2 sm:gap-6">
                    <div>
                      <dt className="font-medium text-[var(--lsh-brand-red)]">
                        {ir.longerTerm.labels.role}
                      </dt>
                      <dd className="mt-2">{option.role}</dd>
                    </div>
                    <div>
                      <dt className="font-medium text-[var(--lsh-brand-red)]">
                        {ir.longerTerm.labels.dependencies}
                      </dt>
                      <dd className="mt-2 text-[var(--lsh-muted)]">{option.dependencies}</dd>
                    </div>
                  </dl>
                </details>
              </StaggerItem>
            ))}
          </Stagger>
        </Container>
      </AnchoredSection>

      <GraphicBand
        graphic={ir.bands.materials.graphic}
        eyebrow={ir.bands.materials.eyebrow}
        statement={ir.bands.materials.statement}
      />

      <AnchoredSection id="materials" offset="sectionNav" className="lsh-section">
        <Container>
          <Reveal>
            <SectionHeading
              eyebrow={ir.materials.eyebrow}
              title={ir.materials.title}
              description={ir.materials.intro}
            />
          </Reveal>
          <Stagger
            as="ul"
            className="mt-8 divide-y divide-[var(--lsh-rule)] border-y border-[var(--lsh-rule-strong)]"
          >
            {ir.materials.records.map((record) => (
              <StaggerItem
                key={record.title}
                as="li"
                className="grid gap-5 py-6 lg:grid-cols-[1.4fr_1fr_auto] lg:gap-8"
              >
                <div>
                  <h3 className="text-xl leading-7">{record.title}</h3>
                  {/* The withdrawn-results note must not suggest figures are still displayed. */}
                  {record.action !== ir.financials.action ? (
                    <p className="mt-3 text-sm leading-6 text-[var(--lsh-muted)]">{record.note}</p>
                  ) : null}
                </div>
                <dl className="grid gap-3 text-sm leading-6">
                  <div>
                    <dt className="font-medium text-[var(--lsh-brand-red)]">
                      {ir.materials.labels.date}
                    </dt>
                    <dd className="mt-1">{record.date}</dd>
                  </div>
                  <div>
                    <dt className="font-medium text-[var(--lsh-brand-red)]">
                      {ir.materials.labels.access}
                    </dt>
                    <dd className="mt-1 text-[var(--lsh-muted)]">{record.category}</dd>
                  </div>
                </dl>
                <div>
                  <ActionLink action={record.action as ActionKey} variant="onLight" />
                </div>
              </StaggerItem>
            ))}
          </Stagger>
          <PublishedDocuments published={documents} />
          <Reveal className="mt-6 max-w-3xl text-sm leading-6 text-[var(--lsh-muted)]">
            <p>{ir.materials.requestNote}</p>
            <p className="mt-3">
              Email actions open your email application; no request is submitted on this website.
            </p>
          </Reveal>
        </Container>
      </AnchoredSection>

      <AnchoredSection
        id="contact"
        offset="sectionNav"
        className="lsh-section bg-[var(--lsh-charcoal)] text-white"
      >
        <Container className="grid gap-8 lg:grid-cols-[1.1fr_0.9fr] lg:gap-12">
          <Reveal>
            <SectionHeading
              tone="onDark"
              eyebrow={ir.contactSection.eyebrow}
              title={ir.contactSection.title}
              description={ir.contactSection.text}
            />
            <div className="mt-6 flex flex-wrap gap-3">
              <ActionLink action={ir.contactSection.primary as ActionKey} />
            </div>
            <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2">
              {ir.contactSection.secondary.map((link) => (
                <ActionLink key={link.action} action={link.action as ActionKey} variant="onDark">
                  {link.label}
                </ActionLink>
              ))}
            </div>
          </Reveal>
          <Reveal className="relative border-t border-white/25 pt-6 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
            <div
              aria-hidden="true"
              className="lsh-contact-graphic pointer-events-none absolute inset-0 hidden overflow-hidden lg:block"
            >
              <Image
                src={getGraphic(ir.contactSection.graphic).src}
                alt=""
                fill
                sizes="(min-width: 1024px) 45vw, 100vw"
                style={{ objectPosition: "80% 50%" }}
                className="object-cover opacity-75"
                draggable={false}
              />
            </div>
            <p className="relative text-sm font-medium text-[var(--lsh-red-on-ink)]">
              {ir.contactSection.channel}
            </p>
            <div className="relative mt-3 grid gap-1 text-base text-white/85">
              <a
                href={`mailto:${ir.contact.email}`}
                className="lsh-action inline-flex w-fit max-w-full items-center gap-3 break-all transition-colors hover:text-white"
              >
                <Mail size={18} aria-hidden="true" className="shrink-0" /> {ir.contact.email}
              </a>
              <a
                href={telHref(ir.contact.phone)}
                className="lsh-action inline-flex w-fit items-center gap-3 transition-colors hover:text-white"
              >
                <Phone size={18} aria-hidden="true" /> {ir.contact.phone}
              </a>
            </div>
            <div
              aria-hidden="true"
              className="lsh-contact-graphic relative mt-6 aspect-[16/9] overflow-hidden lg:hidden"
            >
              <Image
                src={getGraphic(ir.contactSection.graphic).src}
                alt=""
                fill
                sizes="100vw"
                style={{ objectPosition: "80% 50%" }}
                className="object-cover opacity-75"
                draggable={false}
              />
            </div>
          </Reveal>
        </Container>
      </AnchoredSection>

      <AnchoredSection id="disclosures" offset="sectionNav" className="lsh-section">
        <Container className="grid gap-6 lg:grid-cols-[0.7fr_1.3fr] lg:gap-12">
          <Reveal>
            <SectionHeading eyebrow={ir.disclosures.eyebrow} title={ir.disclosures.title} />
          </Reveal>
          <Reveal className="grid gap-5 text-sm leading-6 text-[var(--lsh-muted)]">
            <p>{ir.disclosures.figures}</p>
            <div>
              <h3 className="text-lg leading-7 text-[var(--lsh-charcoal)]">
                {ir.disclosures.forwardLooking.title}
              </h3>
              <p className="mt-2">{ir.disclosures.forwardLooking.text}</p>
            </div>
            <p>{ir.disclosures.offering}</p>
          </Reveal>
        </Container>
      </AnchoredSection>
    </LifeSupplyLayout>
  );
}
