import { ArrowRight, ChevronDown, ExternalLink } from "lucide-react";
import Image from "next/image";

import { ActionLink } from "@/components/public-site/action-link";
import { LifeSupplyLayout } from "@/components/public-site/lifesupply-layout";
import {
  Container,
  Eyebrow,
  PublicHero,
  SectionHeading,
} from "@/components/public-site/lifesupply-primitives";
import { Reveal, Stagger, StaggerItem } from "@/components/public-site/motion";
import { AnchoredSection } from "@/components/public-site/on-this-page";
import type { ActionKey } from "@/lib/public-site/actions";
import { getGraphic, type GraphicKey } from "@/lib/public-site/graphics";
import { LIFE_SUPPLY_CONTENT } from "@/lib/public-site/lifesupply-content";
import {
  getProjectPhotograph,
  type ProjectPhotographKey,
} from "@/lib/public-site/project-photography";

/** Preserve the original Burnaby photograph, crop and dark hero treatment. */
function HeroBackdrop({ project }: { project: ProjectPhotographKey }) {
  const photo = getProjectPhotograph(project);
  return (
    <div aria-hidden="true" className="absolute inset-0">
      <Image
        src={photo.src}
        alt=""
        fill
        priority
        sizes="100vw"
        className="object-cover object-right opacity-80"
        draggable={false}
      />
    </div>
  );
}

/** One native-anchor router for the three commercial jobs and collaboration. */
function Router() {
  const { router } = LIFE_SUPPLY_CONTENT.clinics.hub;
  return (
    <nav
      aria-label="Choose a starting point"
      className="lsh-section border-b border-[var(--lsh-rule)]"
    >
      <Container>
        <Reveal>
          <SectionHeading eyebrow={router.eyebrow} title={router.title} />
        </Reveal>
        <Stagger as="ol" className="mt-8 grid gap-8 lg:grid-cols-3">
          {router.routes.map((route) => {
            const graphic = getGraphic(route.graphic);
            return (
              <StaggerItem as="li" key={route.href}>
                <a
                  href={route.href}
                  className="group grid h-full grid-cols-[5rem_1fr] gap-4 border-t border-[var(--lsh-rule-strong)] pt-5 transition-colors duration-200 hover:border-[var(--lsh-brand-red)] motion-reduce:transition-none sm:grid-cols-[7rem_1fr] lg:grid-cols-[6rem_1fr]"
                >
                  <figure className="relative aspect-[4/3] overflow-hidden">
                    <Image
                      src={graphic.src}
                      alt={graphic.alt}
                      fill
                      sizes="(min-width: 1024px) 96px, (min-width: 640px) 112px, 80px"
                      className="object-contain mix-blend-multiply"
                    />
                  </figure>
                  <div className="flex min-w-0 flex-col">
                    <span
                      aria-hidden="true"
                      className="text-sm font-medium text-[var(--lsh-brand-red)]"
                    >
                      {route.index}
                    </span>
                    <h3 className="mt-2 text-xl leading-7 text-[var(--lsh-charcoal)]">
                      {route.title}
                    </h3>
                    <p className="mt-3 text-sm leading-6 text-[var(--lsh-muted)]">{route.text}</p>
                    <span className="lsh-action mt-auto inline-flex items-center gap-2 pt-4 text-sm text-[var(--lsh-brand-red)]">
                      {route.label}
                      <ArrowRight
                        size={16}
                        aria-hidden="true"
                        className="shrink-0 transition-transform duration-200 group-hover:translate-x-1 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0"
                      />
                    </span>
                  </div>
                </a>
              </StaggerItem>
            );
          })}
        </Stagger>
        <Reveal className="mt-8 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[var(--lsh-rule)] pt-4">
          <p className="text-sm leading-6 text-[var(--lsh-muted)]">{router.collaboration.text}</p>
          <a
            href={router.collaboration.href}
            className="lsh-action inline-flex items-center gap-2 text-sm text-[var(--lsh-brand-red)] underline decoration-[var(--lsh-rule-strong)] underline-offset-4 hover:decoration-[var(--lsh-brand-red)]"
          >
            {router.collaboration.label}
            <ArrowRight size={16} aria-hidden="true" />
          </a>
        </Reveal>
      </Container>
    </nav>
  );
}

/** Planning keeps delivery attribution and all service details in server HTML. */
function PlanningSection() {
  const { clinics } = LIFE_SUPPLY_CONTENT;
  const { hub } = clinics;
  return (
    <AnchoredSection id="planning">
      <section className="lsh-section">
        <Container>
          <div className="grid gap-8 lg:grid-cols-[1.2fr_0.8fr] lg:gap-16">
            <Reveal>
              <SectionHeading
                eyebrow={hub.planning.eyebrow}
                title={hub.planning.title}
                description={hub.planning.intro}
              />
              <div className="mt-6">
                <ActionLink action="plan_clinic" />
              </div>
            </Reveal>
            <Reveal className="self-end border-l-2 border-[var(--lsh-rule-strong)] pl-5">
              <p className="text-sm leading-6 text-[var(--lsh-muted)]">{hub.planning.boundary}</p>
              <h3 className="mt-6 text-lg leading-7 text-[var(--lsh-charcoal)]">
                {hub.specialtiesHeading.title}
              </h3>
              <ul className="mt-3 flex flex-wrap gap-2">
                {clinics.specialties.map((item) => (
                  <li
                    key={item}
                    className="border border-[var(--lsh-rule)] px-3 py-2 text-sm leading-5 text-[var(--lsh-muted)]"
                  >
                    {item}
                  </li>
                ))}
              </ul>
            </Reveal>
          </div>

          <Reveal className="mt-10 border-y border-[var(--lsh-rule)] py-4">
            <Eyebrow>{hub.servicesHeading.eyebrow}</Eyebrow>
            <details className="lsh-disclosure group">
              <summary className="cursor-pointer list-none">
                <h3 className="flex min-h-11 items-center justify-between gap-5 text-xl leading-7 text-[var(--lsh-charcoal)]">
                  {hub.servicesHeading.title}
                  <ChevronDown
                    size={20}
                    aria-hidden="true"
                    className="shrink-0 text-[var(--lsh-brand-red)] transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none"
                  />
                </h3>
              </summary>
              <div className="mt-6 grid gap-7 pb-4 sm:grid-cols-2 lg:grid-cols-4">
                {clinics.services.map((service) => (
                  <div key={service.title} className="border-t border-[var(--lsh-rule)] pt-4">
                    <h4 className="text-lg leading-7 text-[var(--lsh-charcoal)]">
                      {service.title}
                    </h4>
                    <ul className="mt-3 grid gap-2 text-sm leading-6 text-[var(--lsh-muted)]">
                      {service.items.map((item) => (
                        <li key={item} className="lsh-bullet">
                          {item}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </details>
          </Reveal>

          <Reveal className="mt-7 grid gap-4 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
            <div>
              <h3 className="text-xl leading-7 text-[var(--lsh-charcoal)]">Design partnership</h3>
              <p className="mt-2 text-sm leading-6 text-[var(--lsh-brand-red)]">
                {hub.planning.partnershipStatus}
              </p>
            </div>
            <p className="text-base leading-7 text-[var(--lsh-muted)]">
              {hub.planning.partnership}
            </p>
          </Reveal>
        </Container>
      </section>

      <section className="lsh-section bg-[var(--lsh-ink)] text-white">
        <Container>
          <Reveal>
            <SectionHeading
              tone="onDark"
              eyebrow={hub.processHeading.eyebrow}
              title={hub.processHeading.title}
            />
          </Reveal>
          <Stagger as="ol" className="mt-8 grid gap-7 sm:grid-cols-2 lg:grid-cols-4">
            {clinics.process.map((step) => (
              <StaggerItem as="li" key={step.title} className="border-t border-white/20 pt-5">
                <span
                  aria-hidden="true"
                  className="text-sm font-medium text-[var(--lsh-red-on-ink)]"
                >
                  {step.index}
                </span>
                <h3 className="mt-3 text-xl leading-7">{step.title}</h3>
                <p className="mt-3 text-base leading-7 text-white/75">{step.text}</p>
              </StaggerItem>
            ))}
          </Stagger>
        </Container>
      </section>
      <ProjectsSection />
    </AnchoredSection>
  );
}

/** Published project facts retain their original imagery and direct source links. */
function ProjectsSection() {
  const { projects } = LIFE_SUPPLY_CONTENT.clinics;
  const featured = projects.items.filter((project) => "photo" in project);
  const rest = projects.items.filter((project) => !("photo" in project));
  return (
    <section
      id="clinic-projects"
      className="lsh-section scroll-mt-24 border-b border-[var(--lsh-rule)]"
    >
      <Container>
        <Reveal>
          <SectionHeading
            eyebrow={projects.eyebrow}
            title={projects.title}
            description={projects.intro}
          />
        </Reveal>
        <Stagger as="ol" className="mt-8 grid gap-8 lg:grid-cols-3">
          {featured.map((project) => {
            const photo = getProjectPhotograph(project.photo as ProjectPhotographKey);
            return (
              <StaggerItem as="li" key={project.href} className="h-full">
                <a
                  href={project.href}
                  target="_blank"
                  rel="noreferrer"
                  className="group flex h-full flex-col border-t-2 border-[var(--lsh-charcoal)] transition-colors duration-200 hover:border-[var(--lsh-brand-red)] motion-reduce:transition-none"
                >
                  <figure className="relative aspect-[16/9] w-full max-w-full overflow-hidden bg-[var(--lsh-surface)]">
                    <Image
                      src={photo.src}
                      alt={photo.alt}
                      fill
                      sizes="(min-width: 1024px) 30vw, 100vw"
                      className="object-cover transition-transform duration-200 group-hover:scale-[1.02] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
                    />
                  </figure>
                  <div className="flex flex-1 flex-col pt-5">
                    <p className="text-sm leading-6 text-[var(--lsh-brand-red)]">
                      {project.type} · {project.place}
                    </p>
                    <h3 className="mt-2 text-xl leading-7 text-[var(--lsh-charcoal)] transition-colors duration-200 group-hover:text-[var(--lsh-brand-red)] motion-reduce:transition-none">
                      {project.title}
                    </h3>
                    <dl className="mt-5 flex flex-wrap gap-x-7 gap-y-3 border-t border-[var(--lsh-rule)] pt-4 text-sm leading-6">
                      <div>
                        <dt className="text-[var(--lsh-muted)]">{projects.labels.area}</dt>
                        <dd className="font-medium text-[var(--lsh-charcoal)]">{project.area}</dd>
                      </div>
                      <div>
                        <dt className="text-[var(--lsh-muted)]">{projects.labels.year}</dt>
                        <dd className="font-medium text-[var(--lsh-charcoal)]">{project.year}</dd>
                      </div>
                    </dl>
                    <span className="lsh-action mt-auto inline-flex items-center gap-2 pt-4 text-sm text-[var(--lsh-brand-red)]">
                      View project
                      <ExternalLink
                        size={16}
                        aria-hidden="true"
                        className="transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0 motion-reduce:group-hover:translate-y-0"
                      />
                    </span>
                  </div>
                </a>
              </StaggerItem>
            );
          })}
        </Stagger>
        <Stagger
          as="ol"
          className="mt-8 divide-y divide-[var(--lsh-rule)] border-y border-[var(--lsh-rule)]"
        >
          {rest.map((project) => (
            <StaggerItem as="li" key={project.href}>
              <a
                href={project.href}
                target="_blank"
                rel="noreferrer"
                className="group grid gap-2 py-5 transition-colors duration-200 hover:text-[var(--lsh-brand-red)] motion-reduce:transition-none sm:grid-cols-[1fr_auto] sm:gap-x-8"
              >
                <div>
                  <p className="text-sm leading-6 text-[var(--lsh-muted)]">
                    {project.type} · {project.place}
                  </p>
                  <h3 className="mt-1 text-lg leading-7">{project.title}</h3>
                </div>
                <div className="flex items-center gap-5 text-sm leading-6">
                  <p className="text-[var(--lsh-muted)]">
                    {project.area} · {project.year}
                  </p>
                  <ExternalLink
                    size={16}
                    aria-hidden="true"
                    className="shrink-0 text-[var(--lsh-brand-red)] transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0"
                  />
                </div>
              </a>
            </StaggerItem>
          ))}
        </Stagger>
        <Reveal className="mt-6">
          <ActionLink action="view_clinic_projects" variant="text" />
        </Reveal>
      </Container>
    </section>
  );
}

/** Equipment stays quote-led, with the original registered image and crop. */
function EquipmentSection() {
  const page = LIFE_SUPPLY_CONTENT.clinics.equipment;
  const graphic = getGraphic("equipment");
  return (
    <AnchoredSection id="equipment" className="lsh-section bg-[var(--lsh-surface)]">
      <Container className="grid items-stretch gap-8 lg:grid-cols-2 lg:gap-16">
        <Reveal className="lg:order-2">
          <SectionHeading eyebrow={page.eyebrow} title={page.title} description={page.intro} />
          <div className="mt-6 border-t border-[var(--lsh-rule-strong)] pt-5">
            <h3 className="text-xl leading-7 text-[var(--lsh-charcoal)]">{page.quote.title}</h3>
            <ul className="mt-4 grid gap-3 text-base leading-7 text-[var(--lsh-muted)]">
              {page.quote.items.map((item) => (
                <li key={item} className="lsh-bullet">
                  {item}
                </li>
              ))}
            </ul>
          </div>
          <div className="mt-6">
            <ActionLink action="equipment_quote" />
          </div>
        </Reveal>
        <Reveal className="relative min-h-[20rem] lg:order-1">
          <figure className="relative h-full overflow-hidden border-t-4 border-[var(--lsh-brand-red)] bg-[var(--lsh-ink)]">
            <Image
              src={graphic.src}
              alt={graphic.alt}
              width={graphic.width}
              height={graphic.height}
              sizes="(min-width: 1024px) 600px, 100vw"
              className="h-full w-full object-cover"
            />
          </figure>
        </Reveal>
      </Container>
    </AnchoredSection>
  );
}

/** Existing practices can buy without a construction project or program agreement. */
function OngoingSuppliesSection() {
  const page = LIFE_SUPPLY_CONTENT.clinics.ongoingSupplies;
  return (
    <AnchoredSection
      id="ongoing-supplies"
      className="lsh-section border-t border-[var(--lsh-rule)]"
    >
      <Container className="grid gap-8 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16">
        <Reveal>
          <SectionHeading eyebrow={page.eyebrow} title={page.title} description={page.intro} />
          <div className="mt-6 flex flex-wrap gap-3">
            {page.actions.map((action, index) => (
              <ActionLink
                key={action}
                action={action as ActionKey}
                variant={index === 0 ? "primary" : "text"}
              />
            ))}
          </div>
          <p className="mt-3 text-sm leading-6 text-[var(--lsh-muted)]">
            {LIFE_SUPPLY_CONTENT.businesses.hub.professional.emailNote}
          </p>
        </Reveal>
        <div>
          <h3 className="text-xl leading-7 text-[var(--lsh-charcoal)]">{page.categories.title}</h3>
          <Stagger as="ul" className="mt-5 grid gap-x-7 sm:grid-cols-2">
            {page.categories.items.map((item) => (
              <StaggerItem as="li" key={item.href} className="border-t border-[var(--lsh-rule)]">
                <a
                  href={item.href}
                  target="_blank"
                  rel="noreferrer"
                  className="group flex h-full flex-col py-5 transition-colors duration-200 hover:text-[var(--lsh-brand-red)] motion-reduce:transition-none"
                >
                  <h4 className="flex items-start justify-between gap-3 text-lg leading-7">
                    <span>{item.label}</span>
                    <ExternalLink
                      size={16}
                      aria-hidden="true"
                      className="mt-1 shrink-0 text-[var(--lsh-brand-red)] transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0"
                    />
                  </h4>
                  <p className="mt-2 text-sm leading-6 text-[var(--lsh-muted)]">{item.text}</p>
                </a>
              </StaggerItem>
            ))}
          </Stagger>
        </div>
        <Reveal className="border-t border-[var(--lsh-rule)] pt-6 text-sm leading-6 text-[var(--lsh-muted)] lg:col-span-2">
          <p>{page.ordering}</p>
          <p className="mt-3">{page.boundary}</p>
          <p className="mt-3">
            {page.projectPointer}{" "}
            <a
              href={page.projectPointerLink.href}
              className="lsh-action inline-flex items-center text-sm text-[var(--lsh-brand-red)] underline decoration-[var(--lsh-rule-strong)] underline-offset-4 hover:decoration-[var(--lsh-brand-red)]"
            >
              {page.projectPointerLink.label}
            </a>
            .
          </p>
        </Reveal>
      </Container>
    </AnchoredSection>
  );
}

/** Proposed collaboration remains separate from ordinary store procurement. */
function CollaborationSection() {
  const section = LIFE_SUPPLY_CONTENT.clinics.collaboration;
  return (
    <AnchoredSection
      id="collaboration"
      className="lsh-section border-t border-[var(--lsh-rule)] bg-[var(--lsh-warm)]"
    >
      <Container>
        <Reveal className="grid gap-7 border-l-4 border-[var(--lsh-brand-red)] pl-5 lg:grid-cols-[1.4fr_0.6fr] lg:gap-12 lg:pl-8">
          <div>
            <SectionHeading eyebrow={section.eyebrow} title={section.title} />
            <p className="mt-4 text-sm font-medium text-[var(--lsh-brand-red)]">{section.status}</p>
            <p className="mt-3 max-w-3xl text-base leading-7 text-[var(--lsh-muted)]">
              {section.text}
            </p>
            <p className="mt-3 max-w-3xl text-sm leading-6 text-[var(--lsh-muted)]">
              {section.note}
            </p>
          </div>
          <div className="self-center">
            <div className="flex flex-wrap gap-3">
              {section.actions.map((action, index) => (
                <ActionLink
                  key={action}
                  action={action as ActionKey}
                  variant={index === 0 ? "primary" : "text"}
                />
              ))}
            </div>
            <p className="mt-3 text-sm leading-6 text-[var(--lsh-muted)]">
              {LIFE_SUPPLY_CONTENT.businesses.hub.professional.emailNote}
            </p>
          </div>
        </Reveal>
      </Container>
    </AnchoredSection>
  );
}

/** A compact close keeps the three original route illustrations and real actions. */
function ClosingBand() {
  const { close } = LIFE_SUPPLY_CONTENT.clinics.hub;
  return (
    <section className="lsh-section bg-[var(--lsh-ink)] text-white">
      <Container>
        <Reveal>
          <SectionHeading tone="onDark" eyebrow={close.eyebrow} title={close.title} />
        </Reveal>
        <Stagger as="ul" className="mt-8 grid gap-7 lg:grid-cols-3">
          {close.routes.map((route) => (
            <StaggerItem
              as="li"
              key={route.action}
              className="flex h-full flex-col border-t border-white/20 pt-5"
            >
              <div className="flex items-center gap-5">
                <div
                  aria-hidden="true"
                  className="relative aspect-[16/10] w-20 shrink-0 overflow-hidden bg-[var(--lsh-charcoal)] sm:w-28 lg:w-20"
                >
                  <Image
                    src={getGraphic(route.graphic as GraphicKey).src}
                    alt=""
                    fill
                    sizes="(min-width: 1024px) 80px, (min-width: 640px) 112px, 80px"
                    className="object-cover"
                    draggable={false}
                  />
                </div>
                <h3 className="text-lg leading-7 text-white/85">{route.prompt}</h3>
              </div>
              <div className="mt-auto flex min-w-0 flex-col">
                <ActionLink
                  action={route.action as ActionKey}
                  variant="onDark"
                  className="mt-4 self-start"
                />
                {route.action === "clinic_supply_review" ? (
                  <p className="mt-3 text-sm leading-6 text-white/75">
                    {LIFE_SUPPLY_CONTENT.businesses.hub.professional.emailNote}
                  </p>
                ) : null}
              </div>
            </StaggerItem>
          ))}
        </Stagger>
        <Reveal className="mt-8 border-t border-white/20 pt-5 text-sm leading-6 text-white/75">
          <p>{close.qualification}</p>
        </Reveal>
      </Container>
    </section>
  );
}

/** Consolidated commercial page; all redirect fragments remain outside disclosures. */
export function ClinicSolutionsPage() {
  const { hub } = LIFE_SUPPLY_CONTENT.clinics;
  const [primary, secondary] = hub.actions as readonly ActionKey[];
  return (
    <LifeSupplyLayout>
      <PublicHero
        eyebrow={hub.eyebrow}
        title={hub.title}
        description={hub.intro}
        media={<HeroBackdrop project="burnaby" />}
        actions={
          <>
            {primary ? <ActionLink action={primary} /> : null}
            {secondary ? <ActionLink action={secondary} variant="onDark" /> : null}
            <a
              href={hub.supplyRoute.href}
              className="lsh-action flex basis-full flex-col gap-1.5 pt-2 text-sm text-white/80 hover:text-white sm:flex-row sm:items-center sm:gap-2"
            >
              <span>{hub.supplyRoute.text}</span>
              <span className="inline-flex items-center gap-2 self-start text-white underline decoration-[var(--lsh-brand-red)] decoration-2 underline-offset-4 sm:self-auto">
                {hub.supplyRoute.label}
                <ArrowRight size={16} aria-hidden="true" />
              </span>
            </a>
          </>
        }
      />
      <Router />
      <PlanningSection />
      <EquipmentSection />
      <OngoingSuppliesSection />
      <CollaborationSection />
      <ClosingBand />
    </LifeSupplyLayout>
  );
}
