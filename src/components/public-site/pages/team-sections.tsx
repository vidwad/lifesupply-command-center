"use client";

import Image from "next/image";
import { ArrowRight, Mail, Phone, X } from "lucide-react";
import { useEffect } from "react";

import { Container, SectionHeading } from "@/components/public-site/lifesupply-primitives";
import { Reveal, Stagger, StaggerItem } from "@/components/public-site/motion";
import { legacyProfile, legacyTitle, profileAnchor, team } from "@/lib/public-site/content/team";

/** One leadership listing; each original portrait links to its preserved profile target. */
export function LeadershipAndGovernance() {
  const { board } = team;
  return (
    <section
      id="board"
      className="lsh-section scroll-mt-24 border-y border-[var(--lsh-rule)] bg-[var(--lsh-warm)]"
    >
      <Container>
        <Reveal className="max-w-3xl">
          <SectionHeading
            eyebrow={team.hero.eyebrow}
            title={team.hero.title}
            description={team.hero.description}
          />
        </Reveal>
        <Stagger as="ul" className="mt-8 grid gap-x-7 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
          {board.map((director) => (
            <StaggerItem key={director.slug} as="li" className="h-full min-w-0">
              <article className="h-full">
                <a
                  href={`#${profileAnchor(director.slug)}`}
                  aria-haspopup="dialog"
                  aria-controls={profileAnchor(director.slug)}
                  className="group flex h-full flex-col"
                >
                  <div className="relative aspect-[7/8] overflow-hidden bg-[var(--lsh-charcoal)]">
                    <Image
                      src={director.image}
                      alt={director.name}
                      width={700}
                      height={882}
                      sizes="(min-width: 1024px) 300px, (min-width: 640px) 50vw, 100vw"
                      className="h-full w-full object-cover object-top"
                    />
                  </div>
                  <div className="mt-5 flex flex-1 flex-col border-t-2 border-[var(--lsh-rule)] pt-4 transition-colors duration-200 group-hover:border-[var(--lsh-brand-red)] group-focus-visible:border-[var(--lsh-brand-red)] motion-reduce:transition-none">
                    <p className="text-sm leading-6 text-[var(--lsh-brand-red)]">
                      {legacyTitle(director.slug)}
                    </p>
                    <h3 className="mt-2 text-xl leading-7 text-[var(--lsh-charcoal)]">
                      {director.name}
                    </h3>
                    <p className="mt-3 text-sm leading-6 text-[var(--lsh-muted)]">
                      {director.summary}
                    </p>
                    <span className="lsh-action mt-auto inline-flex min-h-11 items-center gap-2 pt-4 text-sm text-[var(--lsh-brand-red)]">
                      {director.linkLabel}
                      <ArrowRight
                        size={16}
                        aria-hidden="true"
                        className="transition-transform duration-200 group-hover:translate-x-0.5 group-focus-visible:translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0 motion-reduce:group-focus-visible:translate-x-0"
                      />
                    </span>
                  </div>
                </a>
              </article>
            </StaggerItem>
          ))}
        </Stagger>
      </Container>
    </section>
  );
}

/**
 * CSS :target remains the no-JavaScript contract. Hydration adds Escape,
 * contained keyboard focus and return to the originating profile link.
 * No profile is gated on this enhancement and no anchor moves into details.
 */
export function ProfileDialogs() {
  useEffect(() => {
    let activeDialog: HTMLElement | null = null;
    let returnFocus: HTMLElement | null = null;
    let previousOverflow = "";

    const release = () => {
      if (!activeDialog) return;
      activeDialog.removeAttribute("aria-modal");
      document.body.style.overflow = previousOverflow;
      activeDialog = null;
    };

    const syncTarget = () => {
      const anchor = window.location.hash.slice(1);
      const profile = team.legacyProfiles.find((entry) => entry.anchor === anchor);
      if (!profile) {
        const previousLink = returnFocus;
        const wasOpen = Boolean(activeDialog);
        release();
        returnFocus = null;
        if (wasOpen) previousLink?.focus({ preventScroll: true });
        return;
      }
      const dialog = document.getElementById(profile.anchor);
      if (!dialog || dialog === activeDialog) return;
      release();
      returnFocus = document.querySelector<HTMLElement>(`#board a[href="#${profile.anchor}"]`);
      activeDialog = dialog;
      previousOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      dialog.setAttribute("aria-modal", "true");
      dialog.querySelector<HTMLElement>("[data-profile-close]")?.focus({ preventScroll: true });
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (!activeDialog) return;
      if (event.key === "Escape") {
        event.preventDefault();
        window.location.hash = "board";
        return;
      }
      if (event.key !== "Tab") return;
      const controls = Array.from(
        activeDialog.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex="0"]',
        ),
      ).filter((element) => element.tabIndex >= 0 && element.getClientRects().length > 0);
      const first = controls[0];
      const last = controls.at(-1);
      if (!first || !last) return;
      if (!activeDialog.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    syncTarget();
    window.addEventListener("hashchange", syncTarget);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("hashchange", syncTarget);
      document.removeEventListener("keydown", onKeyDown);
      release();
    };
  }, []);

  return (
    <>
      {team.legacyProfiles.map((profile) => (
        <ProfileDialog key={profile.slug} slug={profile.slug} />
      ))}
    </>
  );
}

/** Full preserved career record, original portrait and any already published contacts. */
function ProfileDialog({ slug }: { slug: string }) {
  const profile = legacyProfile(slug);
  const headingId = `${profile.anchor}-name`;
  const links = "links" in profile ? (profile.links as readonly ProfileLink[]) : [];
  return (
    <div
      id={profile.anchor}
      className="lsh-profile-dialog"
      role="dialog"
      aria-labelledby={headingId}
      tabIndex={-1}
    >
      <a href="#board" className="lsh-profile-scrim" aria-label="Close profile" tabIndex={-1} />
      <div className="lsh-profile-panel relative">
        <div className="sticky top-0 z-10 flex justify-end border-b border-[var(--lsh-rule)] bg-[var(--lsh-paper)] px-5 py-3 md:px-8">
          <a
            href="#board"
            data-profile-close
            className="lsh-action inline-flex min-h-11 items-center justify-center gap-2 border border-[var(--lsh-rule-strong)] px-4 py-2 text-sm text-[var(--lsh-charcoal)] transition-colors duration-200 hover:border-black hover:bg-black hover:text-white motion-reduce:transition-none"
          >
            Close <X size={16} aria-hidden="true" />
          </a>
        </div>
        <div className="grid gap-7 p-5 md:grid-cols-[minmax(0,17rem)_minmax(0,1fr)] md:gap-10 md:p-8">
          <div>
            <Image
              src={profile.image}
              alt={profile.name}
              width={700}
              height={882}
              sizes="(min-width: 768px) 272px, 100vw"
              className="h-auto w-full border-t-4 border-[var(--lsh-brand-red)] object-cover"
            />
          </div>
          <div className="min-w-0">
            <p className="text-sm leading-6 text-[var(--lsh-brand-red)]">{profile.role}</p>
            <h2
              id={headingId}
              className="mt-2 text-3xl leading-tight text-[var(--lsh-charcoal)] sm:text-4xl"
            >
              {profile.name}
            </h2>
            <div className="mt-6 grid gap-5">
              {profile.bio.map((paragraph) => (
                <p key={paragraph} className="text-base leading-7 text-[var(--lsh-muted)]">
                  {paragraph}
                </p>
              ))}
            </div>
            {links.length > 0 ? (
              <ul className="mt-7 flex flex-wrap gap-3 border-t border-[var(--lsh-rule)] pt-5">
                {links.map((link) => (
                  <li key={link.href}>
                    <a
                      href={link.href}
                      target={link.href.startsWith("http") ? "_blank" : undefined}
                      rel={link.href.startsWith("http") ? "noreferrer" : undefined}
                      className="lsh-action inline-flex min-h-11 items-center gap-2 border border-[var(--lsh-rule-strong)] px-4 py-2 text-sm text-[var(--lsh-charcoal)] transition-colors duration-200 hover:border-black hover:bg-black hover:text-white motion-reduce:transition-none"
                    >
                      {link.href.startsWith("mailto:") ? (
                        <Mail size={16} aria-hidden="true" />
                      ) : link.href.startsWith("tel:") ? (
                        <Phone size={16} aria-hidden="true" />
                      ) : null}
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

type ProfileLink = { label: string; href: string };
