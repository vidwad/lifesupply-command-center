import Image from "next/image";

import { GrowBar, Stagger, StaggerItem } from "@/components/public-site/motion";
import { getGraphic } from "@/lib/public-site/graphics";

type DevelopmentStep = {
  graphic: Parameters<typeof getGraphic>[0];
  title: string;
  text: string;
};

/** Illustrations explain a proposed sequence, not completed development milestones. */
export function DevelopmentDiagram({ steps }: { steps: readonly DevelopmentStep[] }) {
  return (
    <Stagger
      as="ol"
      pace="graphic"
      sequence="development"
      className="relative mt-8 grid gap-8 lg:grid-cols-3 lg:gap-8"
    >
      {steps.map((step, index) => {
        const graphic = getGraphic(step.graphic);
        const last = index === steps.length - 1;
        return (
          <StaggerItem key={step.title} pace="graphic" as="li" className="relative pl-16 lg:pl-0">
            {!last ? (
              <>
                <span
                  aria-hidden="true"
                  className="absolute bottom-[-2rem] left-6 top-6 w-px bg-[var(--lsh-rule-strong)] lg:hidden"
                />
                <span
                  data-sequence-connector
                  aria-hidden="true"
                  className="absolute left-6 top-6 hidden h-px w-[calc(100%+2rem)] bg-[var(--lsh-rule-strong)] lg:block"
                >
                  <GrowBar
                    width="100%"
                    delay={index * 0.16}
                    className="absolute inset-0 block h-px bg-[var(--lsh-brand-red)]"
                  />
                </span>
              </>
            ) : null}
            <span
              aria-hidden="true"
              className="absolute left-0 top-0 z-10 flex h-12 w-12 items-center justify-center rounded-full border border-[var(--lsh-brand-red)] bg-[var(--lsh-warm)] text-sm font-medium text-[var(--lsh-brand-red)] lg:relative"
            >
              {String(index + 1).padStart(2, "0")}
            </span>
            <figure className="lsh-sequence-image relative aspect-[4/3] w-full overflow-hidden border border-[var(--lsh-rule)] bg-[var(--lsh-paper)] lg:mt-6">
              <Image
                src={graphic.src}
                alt={graphic.alt}
                fill
                sizes="(min-width: 1024px) 30vw, 100vw"
                className="object-contain p-4 lg:p-5"
              />
            </figure>
            <h4 className="mt-5 text-xl leading-7 sm:text-2xl sm:leading-8">{step.title}</h4>
            <p className="mt-3 max-w-sm text-base leading-7 text-[var(--lsh-muted)]">{step.text}</p>
          </StaggerItem>
        );
      })}
    </Stagger>
  );
}
