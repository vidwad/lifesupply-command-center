import Image from "next/image";
import { ChevronDown, ExternalLink, Mail, MapPin, Phone } from "lucide-react";

import { ActionLink } from "@/components/public-site/action-link";
import { CopyEmail } from "@/components/public-site/copy-email";
import { GraphicBackdrop } from "@/components/public-site/graphic-backdrop";
import { LifeSupplyLayout } from "@/components/public-site/lifesupply-layout";
import {
  Container,
  PrimaryAction,
  PublicHero,
  SecondaryAction,
  SectionHeading,
} from "@/components/public-site/lifesupply-primitives";
import { Reveal, Stagger, StaggerItem } from "@/components/public-site/motion";
import { AnchoredSection } from "@/components/public-site/on-this-page";
import { IconBadge } from "@/components/public-site/sections";
import { actionBehaviour, type ActionKey } from "@/lib/public-site/actions";
import { OPERATING_BRANDS } from "@/lib/public-site/brands";
import { getGraphic } from "@/lib/public-site/graphics";
import { iconForTitle } from "@/lib/public-site/icon-map";
import { LIFE_SUPPLY_CONTENT } from "@/lib/public-site/lifesupply-content";

const telHref = (phone: string) => `tel:${phone.replace(/[^+\d]/g, "")}`;

/**
 * Verified business contacts and separate store support. All nine intent
 * actions retain their registered destination; no inquiry is submitted here.
 * The retired Partners hub still lands on the visible business-inquiries anchor.
 */
export function ContactPage() {
  const { contact } = LIFE_SUPPLY_CONTENT;
  const directoryPicture = getGraphic("facade");
  const intentsPicture = getGraphic("suppliesAndPlans");

  return (
    <LifeSupplyLayout>
      <PublicHero
        media={<GraphicBackdrop graphic="brandClinics" position="60% 50%" />}
        eyebrow="Contact"
        title="Let’s find the right conversation."
        description="For supply, clinic, supplier or investor inquiries, choose a business contact below. For an existing order, contact the store that took it."
        actions={
          <>
            <PrimaryAction href="#business-inquiries">Business inquiries</PrimaryAction>
            <SecondaryAction href="#store-support" tone="onDark">
              Store order support
            </SecondaryAction>
          </>
        }
      />

      <AnchoredSection id="business-inquiries" className="lsh-section">
        <Container>
          <div className="grid gap-7 lg:grid-cols-[1.6fr_0.6fr] lg:items-center lg:gap-12">
            <Reveal>
              <SectionHeading
                eyebrow={contact.routing.eyebrow}
                title="Choose your business contact."
                description={contact.routing.text}
              />
              <p className="mt-4 max-w-2xl text-sm leading-6 text-[var(--lsh-muted)]">
                Email links open your email application; they do not submit an inquiry on this
                website. If no email application opens, copy the address shown with the route.
              </p>
            </Reveal>
            <Reveal>
              <figure className="relative min-h-52 overflow-hidden bg-[var(--lsh-charcoal)]">
                <Image
                  src={intentsPicture.src}
                  alt={intentsPicture.alt}
                  fill
                  sizes="(min-width: 1024px) 30vw, 100vw"
                  className="object-cover"
                />
              </figure>
            </Reveal>
          </div>

          <Stagger as="ul" className="mt-10 grid gap-x-8 gap-y-7 md:grid-cols-2 xl:grid-cols-3">
            {contact.intents.map((intent) => {
              const behaviour = actionBehaviour(intent.action as ActionKey);
              return (
                <StaggerItem
                  key={intent.label}
                  as="li"
                  className="flex min-w-0 flex-col border-t border-[var(--lsh-rule-strong)] pt-5"
                >
                  <div className="flex items-center gap-3">
                    <IconBadge icon={iconForTitle(intent.label)} size={18} />
                    <h3 className="text-xl leading-7 text-[var(--lsh-charcoal)]">{intent.label}</h3>
                  </div>
                  <p className="mt-3 text-base leading-7 text-[var(--lsh-muted)]">{intent.text}</p>
                  <div className="mt-auto pt-4">
                    <ActionLink action={intent.action as ActionKey} variant="text" />
                    <p className="mt-2 text-sm leading-6 text-[var(--lsh-muted)]">
                      {behaviour.label}
                    </p>
                    {behaviour.address ? (
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 text-sm leading-6 text-[var(--lsh-muted)] [&_button]:min-h-11 [&_button]:text-sm">
                        <span className="break-all">{behaviour.address}</span>
                        <CopyEmail address={behaviour.address} />
                      </div>
                    ) : null}
                  </div>
                </StaggerItem>
              );
            })}
          </Stagger>
        </Container>
      </AnchoredSection>

      <AnchoredSection
        id="store-support"
        className="lsh-section border-y border-[var(--lsh-rule)] bg-[var(--lsh-warm)]"
      >
        <Container className="grid gap-7 lg:grid-cols-[1fr_1fr] lg:gap-16">
          <Reveal>
            <SectionHeading
              eyebrow="Store order support"
              title={contact.existingOrder.title}
              description={contact.existingOrder.text}
            />
          </Reveal>
          <Reveal>
            <ul className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
              {OPERATING_BRANDS.filter((record) => record.supportUrl).map((record) => (
                <li key={record.key}>
                  <a
                    href={record.supportUrl!}
                    target="_blank"
                    rel="noreferrer"
                    className="lsh-action inline-flex min-h-11 items-center gap-2 text-sm text-[var(--lsh-charcoal)] underline decoration-[var(--lsh-rule-strong)] underline-offset-4 transition-colors duration-200 hover:text-[var(--lsh-brand-red)] motion-reduce:transition-none"
                  >
                    {record.name} support
                    <ExternalLink size={14} aria-hidden="true" className="shrink-0" />
                  </a>
                </li>
              ))}
            </ul>
          </Reveal>
        </Container>
      </AnchoredSection>

      <section className="lsh-section">
        <Container className="grid gap-8 lg:grid-cols-[0.8fr_1.5fr] lg:gap-12">
          <Reveal>
            <SectionHeading eyebrow="Directory" title="People and corporate contacts." />
            <figure className="relative mt-6 min-h-56 overflow-hidden border-t-4 border-[var(--lsh-brand-red)] bg-[var(--lsh-charcoal)]">
              <Image
                src={directoryPicture.src}
                alt={directoryPicture.alt}
                fill
                sizes="(min-width: 1024px) 35vw, 100vw"
                className="object-cover"
              />
            </figure>
          </Reveal>
          <Stagger className="divide-y divide-[var(--lsh-rule)] border-y border-[var(--lsh-rule)]">
            {contact.channels.map((channel) => (
              <StaggerItem key={channel.label} as="article" className="py-6">
                <p className="text-sm font-medium leading-6 text-[var(--lsh-brand-red)]">
                  {channel.label}
                </p>
                <h3 className="mt-2 text-2xl leading-8 text-[var(--lsh-charcoal)]">
                  {channel.name}
                </h3>
                <p className="mt-2 max-w-xl text-sm leading-6 text-[var(--lsh-muted)]">
                  {channel.blurb}
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-[var(--lsh-muted)]">
                  <a
                    href={`mailto:${channel.email}`}
                    className="inline-flex min-h-11 items-center gap-2 transition-colors duration-200 hover:text-[var(--lsh-brand-red)] motion-reduce:transition-none"
                  >
                    <Mail size={16} aria-hidden="true" className="shrink-0" />
                    <span className="break-all">{channel.email}</span>
                  </a>
                  <span className="inline-flex [&_button]:min-h-11 [&_button]:text-sm">
                    <CopyEmail address={channel.email} />
                  </span>
                  {"phone" in channel ? (
                    <a
                      href={telHref(channel.phone)}
                      className="inline-flex min-h-11 items-center gap-2 transition-colors duration-200 hover:text-[var(--lsh-brand-red)] motion-reduce:transition-none"
                    >
                      <Phone size={16} aria-hidden="true" className="shrink-0" /> {channel.phone}
                    </a>
                  ) : null}
                  {"address" in channel ? (
                    <address className="flex w-full items-start gap-2 not-italic leading-6">
                      <MapPin size={16} aria-hidden="true" className="mt-1 shrink-0" />
                      {channel.address}
                    </address>
                  ) : null}
                </div>
              </StaggerItem>
            ))}
          </Stagger>
        </Container>
      </section>

      <section className="lsh-section border-t border-[var(--lsh-rule)] bg-[var(--lsh-warm)]">
        <Container>
          <Reveal>
            <SectionHeading eyebrow="Company directory" title="Looking for a company name?" />
            <details className="lsh-disclosure group mt-6 border-y border-[var(--lsh-rule-strong)]">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-5 py-4 text-base font-medium leading-7">
                View operating companies
                <ChevronDown
                  size={18}
                  aria-hidden="true"
                  className="shrink-0 text-[var(--lsh-brand-red)] transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none"
                />
              </summary>
              <p className="max-w-3xl text-sm leading-6 text-[var(--lsh-muted)]">
                {contact.entities.note}
              </p>
              <ul className="mt-6 grid gap-7 pb-6 lg:grid-cols-3">
                {contact.subsidiaries.map((entity) => (
                  <li key={entity.name} className="min-w-0 border-t border-[var(--lsh-rule)] pt-5">
                    <h3 className="text-xl leading-7 text-[var(--lsh-charcoal)]">{entity.name}</h3>
                    <p className="mt-2 text-sm leading-6 text-[var(--lsh-muted)]">
                      {entity.relationship}
                    </p>
                    <p className="mt-3 text-sm leading-6 text-[var(--lsh-muted)]">
                      {entity.detail}
                    </p>
                    {entity.phone ? (
                      <a
                        href={telHref(entity.phone)}
                        className="mt-3 inline-flex min-h-11 items-center gap-2 text-sm text-[var(--lsh-brand-red)] transition-colors duration-200 hover:text-[var(--lsh-red-hover)] motion-reduce:transition-none"
                      >
                        <Phone size={16} aria-hidden="true" /> {entity.phone}
                      </a>
                    ) : null}
                    {entity.url ? (
                      <a
                        href={entity.url}
                        target="_blank"
                        rel="noreferrer"
                        className="lsh-action mt-3 inline-flex min-h-11 items-center gap-2 text-sm text-[var(--lsh-brand-red)] transition-colors duration-200 hover:text-[var(--lsh-red-hover)] motion-reduce:transition-none"
                      >
                        Visit website
                        <span className="sr-only"> for {entity.name}</span>
                        <ExternalLink size={16} aria-hidden="true" className="shrink-0" />
                      </a>
                    ) : null}
                  </li>
                ))}
              </ul>
            </details>
            <ActionLink
              action={contact.entities.action as ActionKey}
              variant="text"
              className="mt-5"
            >
              About the group
            </ActionLink>
          </Reveal>
        </Container>
      </section>
    </LifeSupplyLayout>
  );
}
