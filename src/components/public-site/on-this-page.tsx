import { Container } from "@/components/public-site/lifesupply-primitives";

/**
 * Compact section navigation for the consolidated Solutions pages
 * (consolidation stage 1, 2026-09-10).
 *
 * Each Solutions page is now one long page rather than a hub and several
 * children, so a reader needs to see its shape and jump into it. Plain anchor
 * links: they work with JavaScript disabled, they are real text for a screen
 * reader, and the browser's own fragment handling does the scrolling.
 *
 * The `scroll-mt` on each target section, not here, is what keeps the sticky
 * header from covering a heading a visitor has just jumped to.
 */
export function OnThisPage({
  items,
  label = "On this page",
}: {
  items: readonly { href: string; label: string }[];
  label?: string;
}) {
  return (
    <nav aria-label={label} className="border-y border-[var(--lsh-rule)] px-5 py-5 lg:px-8">
      {/*
       * Below the large breakpoint the list is one line that scrolls sideways
       * and runs to the screen's edge, so a cut-off label shows there is
       * more; the label stays put. From lg up it wraps as before.
       */}
      <Container className="flex items-baseline gap-x-5 lg:flex-wrap lg:gap-x-8 lg:gap-y-3">
        <span className="lsh-display shrink-0 text-sm text-[var(--lsh-brand-red)]">{label}</span>
        <ul className="lsh-scroll-row -mr-5 min-w-0 flex-1 gap-x-7 pr-5 lg:mr-0 lg:flex-none lg:gap-y-2 lg:pr-0">
          {items.map((item) => (
            <li key={item.href}>
              <a
                href={item.href}
                className="lsh-display inline-flex min-h-11 items-center text-sm text-[var(--lsh-muted)] underline decoration-[var(--lsh-rule-strong)] underline-offset-4 transition-colors hover:text-[var(--lsh-brand-red)] hover:decoration-[var(--lsh-brand-red)]"
              >
                {item.label}
              </a>
            </li>
          ))}
        </ul>
      </Container>
    </nav>
  );
}

/**
 * A section a fragment link can land on. The scroll margin clears whatever is
 * sticky above it, so the heading is not hidden after a jump, and the id is
 * on the section itself so the whole block is the target rather than a
 * heading floating above its own content.
 */
export function AnchoredSection({
  id,
  className = "",
  offset = "header",
  backTo,
  children,
}: {
  id: string;
  className?: string;
  /**
   * What has to be cleared above the section:
   *
   *   header      the sticky site header alone
   *   sectionNav  the header and a sticky in-page navigation beneath it
   *
   * Medical Supply Solutions carries both since 2026-09-12. The header-only
   * margin cleared 75px and the second bar ends at 135, so every section
   * anchor on that page arrived underneath it.
   */
  offset?: "header" | "sectionNav";
  /**
   * A way back to the index this section belongs to.
   *
   * Added for the eight pathway sections (consolidation stage 5): a reader
   * who follows a redirect lands in the middle of a long reference page with
   * no indication that a catalogue exists above them. A plain anchor, so it
   * works with JavaScript disabled like everything else here.
   */
  backTo?: { href: string; label: string };
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      className={`${offset === "sectionNav" ? "scroll-mt-44" : "scroll-mt-24"} ${className}`.trim()}
    >
      {children}
      {backTo ? (
        <p className="mx-auto mt-10 max-w-7xl px-5 lg:px-8">
          <a
            href={backTo.href}
            className="lsh-action inline-flex items-center gap-2 text-sm text-[var(--lsh-muted)] transition-colors hover:text-[var(--lsh-brand-red)]"
          >
            <span aria-hidden="true">↑</span> {backTo.label}
          </a>
        </p>
      ) : null}
    </section>
  );
}
