import { ActionLink } from "@/components/public-site/action-link";
import { GraphicBackdrop } from "@/components/public-site/graphic-backdrop";
import { LifeSupplyLayout } from "@/components/public-site/lifesupply-layout";
import {
  Container,
  PublicHero,
  SectionHeading,
} from "@/components/public-site/lifesupply-primitives";
import { Reveal } from "@/components/public-site/motion";
import { IconBadge } from "@/components/public-site/sections";
import type { ActionKey } from "@/lib/public-site/actions";
import { policies, type PolicyKey } from "@/lib/public-site/content/policies";

const POLICY_ICONS: Record<PolicyKey, string> = {
  privacy: "shield",
  terms: "scroll",
  accessibility: "users",
};

/** A stable in-page anchor from a section title. */
const anchor = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-");

/** `/privacy/`, `/terms/`, `/accessibility/` — one template, three statements of current behaviour. */
export function PolicyPage({ policy }: { policy: PolicyKey }) {
  const p = policies[policy];
  return (
    <LifeSupplyLayout>
      <PublicHero
        media={<GraphicBackdrop graphic="facade" position="70% 40%" />}
        eyebrow={p.eyebrow}
        title={p.title}
        description={p.intro}
      />
      <section className="lsh-section">
        <Container className="grid items-start gap-9 lg:grid-cols-[17rem_minmax(0,1fr)] lg:gap-16">
          {/* Keep navigation static and visible; sticky only on wide screens. */}
          <aside className="min-w-0 border-t-2 border-[var(--lsh-brand-red)] bg-[var(--lsh-warm)] p-5 lg:sticky lg:top-32 lg:p-6">
            <div className="flex items-center gap-4">
              <IconBadge icon={POLICY_ICONS[policy]} />
              <p className="text-sm leading-6 text-[var(--lsh-muted)]">Effective {p.effective}</p>
            </div>
            <nav aria-label="On this page" className="mt-6">
              <SectionHeading
                eyebrow=""
                title="On this page"
                className="[&_h2]:text-xl [&_h2]:leading-7"
              />
              <ol className="mt-3 divide-y divide-[var(--lsh-rule)]">
                {p.sections.map((section) => (
                  <li key={section.title}>
                    <a
                      href={`#${anchor(section.title)}`}
                      className="flex min-h-11 items-center border-l-2 border-transparent py-2 pl-3 text-sm leading-6 text-[var(--lsh-charcoal)] transition-colors duration-150 hover:border-[var(--lsh-brand-red)] hover:text-[var(--lsh-brand-red)] focus-visible:border-[var(--lsh-brand-red)] motion-reduce:transition-none"
                    >
                      {section.title}
                    </a>
                  </li>
                ))}
              </ol>
            </nav>
          </aside>
          <div className="min-w-0 max-w-[68ch]">
            <div className="grid gap-8 lg:gap-10">
              {p.sections.map((section) => (
                <section
                  key={section.title}
                  id={anchor(section.title)}
                  className="scroll-mt-32 border-t border-[var(--lsh-rule)] pt-6 lg:pt-7"
                >
                  {/* The fragment target stays outside the animated content. */}
                  <Reveal>
                    <SectionHeading
                      eyebrow=""
                      title={section.title}
                      className="[&_h2]:text-2xl [&_h2]:leading-8"
                    />
                    <div className="mt-4 space-y-4 text-base leading-7 text-[var(--lsh-muted)] lg:leading-8">
                      {section.paragraphs.map((paragraph) => (
                        <p key={paragraph}>{paragraph}</p>
                      ))}
                    </div>
                    {"items" in section && section.items ? (
                      <ul className="mt-5 grid gap-3 text-base leading-7 text-[var(--lsh-charcoal)]">
                        {section.items.map((item) => (
                          <li key={item} className="lsh-bullet">
                            {item}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </Reveal>
                </section>
              ))}
            </div>
            <div className="mt-8 border-t border-[var(--lsh-rule)] pt-6 lg:mt-10 lg:pt-7">
              <ActionLink action={p.action as ActionKey} />
            </div>
          </div>
        </Container>
      </section>
    </LifeSupplyLayout>
  );
}
