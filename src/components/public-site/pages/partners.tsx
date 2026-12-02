import { ActionLink } from "@/components/public-site/action-link";
import { GraphicBackdrop } from "@/components/public-site/graphic-backdrop";
import { LifeSupplyLayout } from "@/components/public-site/lifesupply-layout";
import {
  Container,
  PublicHero,
  SectionHeading,
} from "@/components/public-site/lifesupply-primitives";
import { Reveal, Stagger, StaggerItem } from "@/components/public-site/motion";
import { partners } from "@/lib/public-site/content/partners";

/**
 * A focused introduction for business owners and advisers, not a transaction
 * announcement. All fit, structure and confidentiality copy remains typed;
 * the direct enquiry opens email and does not collect information on this site.
 */
export function PartnerAcquisitionsPage() {
  const a = partners.acquisitions;
  return (
    <LifeSupplyLayout>
      <PublicHero
        media={<GraphicBackdrop graphic="boardroom" position="70% 50%" />}
        eyebrow={a.eyebrow}
        title={a.title}
        description={a.intro[0]}
        actions={
          <div>
            <ActionLink action="acquisition_inquiry" />
            <p className="mt-3 max-w-lg text-sm leading-6 text-white/75">
              Opens your email application. {a.introduction.note}
            </p>
          </div>
        }
      />

      <section className="lsh-section">
        <Container className="grid gap-8 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16">
          <Reveal>
            <SectionHeading
              eyebrow={a.interests.eyebrow}
              title={a.interests.title}
              description={a.intro[1]}
            />
          </Reveal>
          <Stagger
            as="ul"
            className="divide-y divide-[var(--lsh-rule)] border-y border-[var(--lsh-rule)]"
          >
            {a.interests.items.map((item, index) => (
              <StaggerItem
                key={item.title}
                as="li"
                className="grid gap-3 py-6 sm:grid-cols-[2rem_1fr] sm:gap-5"
              >
                <span
                  aria-hidden="true"
                  className="text-sm font-medium leading-7 text-[var(--lsh-brand-red)]"
                >
                  {String(index + 1).padStart(2, "0")}
                </span>
                <div>
                  <h3 className="text-xl leading-7">{item.title}</h3>
                  <p className="mt-3 text-base leading-7 text-[var(--lsh-muted)]">{item.text}</p>
                </div>
              </StaggerItem>
            ))}
          </Stagger>
        </Container>
      </section>

      <section className="lsh-section border-y border-[var(--lsh-rule)] bg-[var(--lsh-warm)]">
        <Container className="grid gap-10 lg:grid-cols-[1.15fr_0.85fr] lg:gap-16">
          <div>
            <Reveal>
              <SectionHeading eyebrow={a.fit.eyebrow} title={a.fit.title} />
            </Reveal>
            <Stagger as="dl" className="mt-8 divide-y divide-[var(--lsh-rule)]">
              {a.fit.items.map((item) => (
                <StaggerItem key={item.title} className="py-5 first:pt-0 last:pb-0">
                  <dt className="text-lg font-medium leading-7">{item.title}</dt>
                  <dd className="mt-2 text-base leading-7 text-[var(--lsh-muted)]">{item.text}</dd>
                </StaggerItem>
              ))}
            </Stagger>
          </div>
          <Reveal className="border-t-4 border-[var(--lsh-brand-red)] bg-[var(--lsh-paper)] p-6 lg:self-start lg:p-8">
            <SectionHeading
              eyebrow={a.structures.eyebrow}
              title={a.structures.title}
              description={a.structures.text}
            />
          </Reveal>
        </Container>
      </section>

      <section className="lsh-section">
        <Container>
          <div className="grid gap-8 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16">
            <Reveal>
              <SectionHeading eyebrow={a.process.eyebrow} title={a.process.title} />
            </Reveal>
            <Stagger
              as="ol"
              className="divide-y divide-[var(--lsh-rule)] border-y border-[var(--lsh-rule)]"
            >
              {a.process.items.map((step) => (
                <StaggerItem
                  key={step.index}
                  as="li"
                  className="grid grid-cols-[2rem_1fr] gap-4 py-6 sm:gap-5"
                >
                  <span
                    aria-hidden="true"
                    className="text-sm font-medium leading-7 text-[var(--lsh-brand-red)]"
                  >
                    {step.index}
                  </span>
                  <div>
                    <h3 className="text-xl leading-7">{step.title}</h3>
                    <p className="mt-2 text-base leading-7 text-[var(--lsh-muted)]">{step.text}</p>
                  </div>
                </StaggerItem>
              ))}
            </Stagger>
          </div>
          <Reveal className="mt-10 grid gap-6 border-l-2 border-[var(--lsh-brand-red)] bg-[var(--lsh-warm)] p-6 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16 lg:p-8">
            <h3 className="max-w-sm text-2xl leading-8">{a.introduction.title}</h3>
            <div>
              <ul className="grid gap-x-8 gap-y-3 text-base leading-7 sm:grid-cols-2">
                {a.introduction.items.map((item) => (
                  <li key={item} className="lsh-bullet">
                    {item}
                  </li>
                ))}
              </ul>
              <p className="mt-5 text-sm font-medium leading-6 text-[var(--lsh-muted)]">
                {a.introduction.note}
              </p>
            </div>
          </Reveal>
        </Container>
      </section>

      <section className="lsh-section bg-[var(--lsh-charcoal)] text-white">
        <Container className="grid gap-8 lg:grid-cols-[1.2fr_0.8fr] lg:items-center lg:gap-16">
          <Reveal>
            <SectionHeading
              tone="onDark"
              eyebrow={a.contact.eyebrow}
              title={a.contact.title}
              description={a.contact.text}
            />
          </Reveal>
          <Reveal>
            <div className="flex flex-wrap items-center gap-3">
              {a.actions.map((action, index) => (
                <ActionLink
                  key={action}
                  action={action}
                  variant={index === 0 ? "primary" : "onDark"}
                />
              ))}
            </div>
            <p className="mt-4 text-sm leading-6 text-white/75">
              The enquiry link opens your email application; nothing is submitted on this website.
            </p>
          </Reveal>
        </Container>
      </section>
    </LifeSupplyLayout>
  );
}
