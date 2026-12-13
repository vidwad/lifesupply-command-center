"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, ExternalLink, Mail, Menu, Phone, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { CommandCenterLoginLink, Eyebrow } from "@/components/public-site/lifesupply-primitives";
import { ScrollToTop } from "@/components/public-site/scroll-to-top";
import { SupplierMarquee } from "@/components/public-site/supplier-marquee";
import { OPERATING_BRANDS, brandGeography } from "@/lib/public-site/brands";
import { LIFE_SUPPLY_CONTENT, LIFE_SUPPLY_ROUTES } from "@/lib/public-site/lifesupply-content";
import { measurementAttributes } from "@/lib/public-site/measurement";
import {
  FOOTER_SECTION_LINKS,
  LIFE_SUPPLY_NAVIGATION,
  buildPrimaryNavigation,
  buildLegalNavigation,
  buildUtilityNavigation,
  type NavGroup,
  type NavLink,
} from "@/lib/public-site/routes";
import { useScrollDirection } from "@/lib/public-site/use-scroll-direction";

/** Derived once from the route registry: only live destinations reach a menu. */
const PRIMARY_NAV = buildPrimaryNavigation();
const UTILITY_NAV = buildUtilityNavigation();
const LEGAL_NAV = buildLegalNavigation();

/** Routes are stored with a trailing slash; the live pathname may or may not carry one. */
function isActiveRoute(pathname: string | null, href: string) {
  const strip = (value: string) => value.replace(/\/+$/, "") || "/";
  return strip(pathname ?? "") === strip(href);
}

/*
 * The red rule under a navigation label: a bar that widens across the label
 * on hover, with no motion under reduced motion. The links use it, and so
 * does the Solutions label, which is a button because it has no page of its
 * own (product owner, 2026-12-13: it was the one item without the line).
 */
const NAV_RULE =
  "after:absolute after:bottom-0 after:left-0 after:h-0.5 after:bg-[var(--lsh-brand-red)] after:transition-[width] after:duration-300 motion-reduce:after:transition-none";

/**
 * A navigation link with the LLD interaction: the active page carries a
 * short red bar under the first few letters rather than a rule across the
 * whole label; hovering extends the bar across the word. The link is only as
 * wide as its text, so the bar never stretches across a grid column. The
 * extension is the only motion, and it is switched off under reduced motion.
 *
 *   inline  header and footer lists
 *   menu    rows inside a dropdown or the mobile panel
 *
 * External destinations (the operating brands) open in a new tab and carry
 * the external icon; internal ones use next/link. `forceActive` lets a group
 * trigger show as current when one of its children is the current page.
 */
function NavItem({
  href,
  label,
  onNavigate,
  className = "",
  variant = "inline",
  external = false,
  forceActive = false,
  neverCurrent = false,
  attributes,
}: {
  href: string;
  label: string;
  onNavigate?: () => void;
  className?: string;
  /**
   * inline: menu item with the red rule, used in the footer and the mobile
   * panel; primary: the same item one step larger, for the desktop header
   * only (product owner, 2026-09-12); utility: strip link, colour change
   * only; menu: dropdown row.
   */
  variant?: "inline" | "primary" | "utility" | "menu";
  external?: boolean;
  /** Inert measurement data attributes (measurement.ts); never a handler. */
  attributes?: Record<string, string>;
  forceActive?: boolean;
  /** An "Overview" row repeats the group's own destination; it never claims aria-current. */
  neverCurrent?: boolean;
}) {
  const pathname = usePathname();
  const active = !neverCurrent && (forceActive || (!external && isActiveRoute(pathname, href)));
  const classes =
    variant === "inline" || variant === "primary"
      ? `lsh-display relative inline-flex min-h-11 min-w-11 w-fit items-center gap-1 py-2 text-sm transition-colors ${NAV_RULE} hover:after:w-full ${
          active ? "text-white after:w-5" : "text-white/85 after:w-0 hover:text-white"
        } ${className}`.trim()
      : variant === "utility"
        ? `lsh-display inline-flex min-h-11 w-fit items-center gap-1 py-2 text-sm transition-colors ${
            active ? "text-white" : "text-white/85 hover:text-white"
          } ${className}`.trim()
        : `flex min-h-11 items-center gap-2 border-l-2 px-4 py-2 text-sm transition-colors hover:bg-white/10 hover:text-white ${
            active ? "border-[var(--lsh-brand-red)] text-white" : "border-transparent text-white/85"
          } ${className}`.trim();
  const content = (
    <>
      {label}
      {external ? <ExternalLink size={12} aria-hidden="true" /> : null}
    </>
  );
  if (external) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        onClick={onNavigate}
        className={classes}
        {...attributes}
      >
        {content}
      </a>
    );
  }
  return (
    <Link
      {...attributes}
      href={href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={classes}
    >
      {content}
    </Link>
  );
}

/**
 * A primary-navigation group: the trigger is a real link to the group's hub
 * page, and its dropdown lists the live children. The dropdown opens on
 * hover, on keyboard focus inside the group (so Tab reaches every row), and
 * on the chevron button for touch and assistive technology; Escape closes
 * it. No destination in a menu is ever a planned route (routes.ts).
 *
 * A group with no hub — Solutions since 2026-09-10 — has no page to link to,
 * so the label itself becomes the disclosure button rather than a link that
 * goes nowhere, and the panel has no "Overview" row. It is still reachable by
 * keyboard and by touch, and still never depends on hover.
 */
function NavGroupMenu({ group }: { group: NavGroup }) {
  const pathname = usePathname();
  // The menu ends at the page's right edge, so the last group's panel opens
  // leftward; every other panel is left-aligned under its trigger. Investors
  // is the last group with a dropdown, so its panel opens leftward.
  const panelAlign = group.key === "investors" ? "right-0" : "left-0";
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const openedByFocusRef = useRef(false);
  const pointerFocusRef = useRef(false);
  const restoringFocusRef = useRef(false);
  const closePanel = () => {
    openedByFocusRef.current = false;
    setOpen(false);
  };
  const childActive = group.links.some(
    (link) => !link.external && isActiveRoute(pathname, link.href),
  );

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      openedByFocusRef.current = false;
      setOpen(false);
      restoringFocusRef.current = true;
      triggerRef.current?.focus();
      restoringFocusRef.current = false;
    };
    // A hovered panel may be open while keyboard focus is elsewhere.
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  if (group.links.length === 0) {
    // A group with neither children nor a hub cannot render anything; the
    // registry does not produce one, and this keeps that true by construction.
    return group.href === null ? null : (
      <NavItem href={group.href} label={group.label} variant="primary" />
    );
  }

  return (
    <div
      className="relative flex items-center"
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") setOpen(true);
      }}
      onMouseLeave={(event) => {
        if (!event.currentTarget.contains(document.activeElement)) closePanel();
      }}
      onPointerDownCapture={() => {
        pointerFocusRef.current = true;
        openedByFocusRef.current = false;
      }}
      onPointerUpCapture={() => {
        pointerFocusRef.current = false;
      }}
      onPointerCancel={() => {
        pointerFocusRef.current = false;
      }}
      onFocusCapture={(event) => {
        if (
          !restoringFocusRef.current &&
          !pointerFocusRef.current &&
          !event.currentTarget.contains(event.relatedTarget as Node | null)
        ) {
          // Tab opens the disclosure. Its first Enter/Space activation must
          // not immediately undo that automatic opening.
          openedByFocusRef.current = true;
          setOpen(true);
        }
      }}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          pointerFocusRef.current = false;
          closePanel();
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Tab" && event.target === triggerRef.current) {
          openedByFocusRef.current = false;
        }
        if (event.key !== "Escape" || !open) return;
        event.preventDefault();
        event.stopPropagation();
        closePanel();
        // Moving focus out of a panel must not reopen it through onFocus.
        restoringFocusRef.current = true;
        triggerRef.current?.focus();
        restoringFocusRef.current = false;
      }}
    >
      {group.href === null ? null : (
        <NavItem
          href={group.href}
          label={group.label}
          variant="primary"
          forceActive={childActive}
        />
      )}
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          if (openedByFocusRef.current) {
            openedByFocusRef.current = false;
            return;
          }
          setOpen((value) => !value);
        }}
        aria-expanded={open}
        aria-controls={`lsh-menu-${group.key}`}
        aria-label={`${open ? "Close" : "Open"} ${group.label} menu`}
        className={
          group.href === null
            ? `group/label lsh-display inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap text-sm transition-colors ${
                childActive ? "text-white" : "text-white/85 hover:text-white"
              }`
            : "grid h-11 w-11 place-items-center text-white/85 transition-colors hover:text-white"
        }
      >
        {group.href === null ? (
          // The rule sits under the word, as it does under a link, and not
          // under the chevron; hovering any part of the button extends it.
          <span
            data-nav-label
            className={`relative inline-flex min-h-11 items-center py-2 ${NAV_RULE} group-hover/label:after:w-full ${
              childActive ? "after:w-5" : "after:w-0"
            }`}
          >
            {group.label}
          </span>
        ) : null}
        <ChevronDown
          size={13}
          aria-hidden="true"
          className={`transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
        />
      </button>
      <div
        id={`lsh-menu-${group.key}`}
        hidden={!open}
        inert={!open}
        className={`absolute top-full z-50 w-64 ${panelAlign} pt-4 transition-all duration-200 motion-reduce:transition-none ${
          open ? "visible opacity-100" : "invisible opacity-0"
        }`}
      >
        <ul className="border border-white/15 bg-[var(--lsh-charcoal)] p-2 shadow-xl shadow-black/40">
          {/* The group's own page, so a visitor who goes straight to the dropdown does not miss it. */}
          {group.href === null ? null : (
            <li>
              <NavItem
                href={group.href}
                label={group.hubLabel ?? "Overview"}
                variant="menu"
                neverCurrent
                onNavigate={closePanel}
              />
            </li>
          )}
          {group.links.map((link) => (
            <li
              key={link.href}
              className={link.separated ? "mt-2 border-t border-white/15 pt-2" : undefined}
            >
              <NavItem
                href={link.href}
                label={link.label}
                external={link.external}
                variant="menu"
                onNavigate={closePanel}
              />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

const telHref = (phone: string) => `tel:${phone.replace(/[^+\d]/g, "")}`;

/**
 * Public shell.
 *
 *   - a charcoal utility strip carries contact and the store shortcut;
 *     the external staff-only Command Center login stays in the footer;
 *   - the header hides as the visitor reads down and returns the moment they
 *     scroll up (never while the mobile menu is open, never while keyboard
 *     focus is inside it, and never near the top of the page);
 *   - primary navigation keeps About / Medical Supplies / Solutions /
 *     Investors / Contact, with live children in the two disclosures;
 *   - every dropdown and every expanded mobile group opens with an
 *     overview row when the group has a page of its own;
 *   - the mobile panel lists every group and link without a hover
 *     requirement, keeps its groups collapsed (one open at a time, the
 *     current page's group open first) so it fits a phone screen, and closes
 *     on route change;
 *   - a back-to-top control appears bottom right once the visitor has read
 *     down (scroll-to-top.tsx);
 *   - the footer names the four operating brands with their verified links.
 *
 * The mark is white on transparent and must stay on ink (docs/40).
 */
export function LifeSupplyLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  // The panel remembers the route it was opened on and is open only while
  // that is still the current route, so navigating closes it with no effect
  // and no extra render: derived state, not synchronised state.
  const [menuOpenedOn, setMenuOpenedOn] = useState<string | null>(null);
  const isMenuOpen = menuOpenedOn !== null && menuOpenedOn === pathname;
  const mobileToggleRef = useRef<HTMLButtonElement>(null);
  const closeMenu = () => setMenuOpenedOn(null);
  // The panel keeps its groups collapsed so the list fits a phone screen;
  // one group is open at a time, and opening the panel expands the group
  // that holds the current page.
  const activeGroup = PRIMARY_NAV.find(
    (group) =>
      (group.href !== null && isActiveRoute(pathname, group.href)) ||
      group.links.some((link) => !link.external && isActiveRoute(pathname, link.href)),
  );
  const [expandedGroup, setExpandedGroup] = useState<string | null>(null);
  const toggleMenu = () => {
    setExpandedGroup(activeGroup?.key ?? null);
    setMenuOpenedOn((openedOn) => (openedOn === pathname ? null : pathname));
  };
  const toggleGroup = (key: string) =>
    setExpandedGroup((current) => (current === key ? null : key));
  const [focusWithinHeader, setFocusWithinHeader] = useState(false);
  const scrollingDown = useScrollDirection();
  const headerHidden = scrollingDown && !isMenuOpen && !focusWithinHeader;

  const { brand, contact, homepage } = LIFE_SUPPLY_CONTENT;
  const corporate = contact.channels.find((channel) => channel.label === "Corporate office");
  const investors = contact.channels.find((channel) => channel.label === "Investor relations");

  // Escape returns focus even when the visitor has tabbed into a mobile group.
  useEffect(() => {
    if (!isMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setMenuOpenedOn(null);
      mobileToggleRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isMenuOpen]);

  const renderUtility = (link: NavLink, onNavigate?: () => void) => (
    <NavItem
      key={link.href}
      href={link.href}
      label={link.label}
      variant="utility"
      onNavigate={onNavigate}
      className=""
    />
  );

  return (
    <div
      className="lsh-shell min-h-screen bg-[var(--lsh-paper)] text-[var(--lsh-charcoal)]"
      /*
       * The space the header occupies at the top of the viewport right now:
       * its full height while it is shown, nothing while it has hidden on
       * the way down. A sticky in-page navigation reads it, so it sits flush
       * under the header when the header is there and flush to the top when
       * it is not, instead of leaving a header-sized gap (product owner,
       * 2026-09-13).
       */
      style={{ "--lsh-header-offset": headerHidden ? "0px" : "4.5rem" } as React.CSSProperties}
    >
      <a
        href="#lsh-main"
        className="lsh-primary-action lsh-display sr-only min-h-11 px-4 py-2 text-sm focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60]"
      >
        Skip to content
      </a>

      {/* Utility strip: scrolls away with the page; the header below is what sticks. */}
      <div className="border-b border-white/10 bg-[var(--lsh-charcoal)] text-white">
        <div className="mx-auto flex min-h-11 max-w-7xl items-center justify-between gap-4 px-5 lg:px-8">
          <div className="flex min-w-0 items-center gap-5">
            {corporate ? (
              <a
                href={`mailto:${corporate.email}`}
                className="lsh-display inline-flex min-h-11 items-center gap-1.5 text-sm text-white/85 transition-colors hover:text-white"
              >
                <Mail size={12} aria-hidden="true" /> {corporate.email}
              </a>
            ) : null}
            {investors && "phone" in investors ? (
              <a
                href={telHref(investors.phone)}
                className="lsh-display hidden min-h-11 items-center gap-1.5 text-sm text-white/85 transition-colors hover:text-white md:inline-flex"
              >
                <Phone size={12} aria-hidden="true" /> {investors.label} {investors.phone}
              </a>
            ) : null}
          </div>
          <nav className="flex items-center gap-5" aria-label="Utility navigation">
            <div className="hidden items-center gap-5 md:flex">
              {UTILITY_NAV.map((link) => renderUtility(link))}
            </div>
          </nav>
        </div>
      </div>

      {/* Hides as the visitor reads down, returns the moment they scroll up. */}
      <header
        className={`sticky top-0 z-50 border-b border-t-2 border-white/15 border-t-[var(--lsh-brand-red)] bg-black/95 text-white shadow-lg shadow-black/25 backdrop-blur-md transition-transform duration-300 ease-out motion-reduce:transition-none ${
          headerHidden ? "-translate-y-full" : "translate-y-0"
        }`}
        onFocusCapture={() => setFocusWithinHeader(true)}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setFocusWithinHeader(false);
            closeMenu();
          }
        }}
      >
        <div className="mx-auto flex h-[4.5rem] max-w-7xl items-center justify-between gap-6 px-5 lg:px-8">
          <Link
            href={LIFE_SUPPLY_ROUTES.home}
            className="flex min-h-11 shrink-0 items-center"
            aria-label="LifeSupply Health home"
          >
            <Image
              src={brand.image}
              alt=""
              width={brand.imageWidth}
              height={brand.imageHeight}
              className="h-8 w-auto sm:h-9"
              priority
            />
          </Link>

          <nav
            /*
             * The row centres both boxes, but the logo is a lockup: its
             * triangle mark rises well above the LIFESUPPLY wordmark, so the
             * wordmark's cap block sits in the lower part of the image. Its
             * centre measures at 70.4% of the logo's height, not 50%, which
             * left the menu reading about 7px high. The nudge puts the menu's
             * caps on the wordmark's optical line (product owner, 2026-09-12).
             */
            className="hidden translate-y-[7px] items-center justify-end gap-3.5 xl:flex xl:flex-1 2xl:gap-5"
            aria-label="Primary navigation"
          >
            {PRIMARY_NAV.map((group) => (
              <NavGroupMenu key={group.key} group={group} />
            ))}
          </nav>

          <div className="flex items-center gap-3 xl:hidden">
            <button
              ref={mobileToggleRef}
              type="button"
              className="inline-grid h-11 w-11 place-items-center border border-white/30 text-white transition-colors hover:border-white"
              onClick={toggleMenu}
              aria-expanded={isMenuOpen}
              aria-controls="lsh-mobile-menu"
              aria-label={isMenuOpen ? "Close navigation" : "Open navigation"}
            >
              {isMenuOpen ? (
                <X size={20} aria-hidden="true" />
              ) : (
                <Menu size={20} aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {isMenuOpen ? (
          <nav
            id="lsh-mobile-menu"
            className="max-h-[calc(100vh-4.5rem)] overflow-y-auto border-t border-white/15 bg-[var(--lsh-charcoal)] px-5 py-4 xl:hidden"
            aria-label="Mobile navigation"
          >
            <div className="mx-auto grid max-w-7xl gap-1.5">
              {PRIMARY_NAV.map((group) => (
                <div key={group.key} className="grid gap-1">
                  <div className="flex items-center justify-between gap-4">
                    {/*
                     * Solutions has no page of its own, so its label is a
                     * button that opens the group rather than a link that
                     * goes nowhere. It is styled as the other labels are, and
                     * it keeps the same bordered chevron beside it, so every
                     * row in the panel reads the same way (product owner,
                     * 2026-09-11). The line extends only where the device
                     * can hover: a touch screen keeps a tapped button
                     * "hovered", and this one stays on the page when tapped,
                     * so the line would otherwise be left under it.
                     */}
                    {group.href === null ? (
                      <button
                        type="button"
                        onClick={() => toggleGroup(group.key)}
                        aria-expanded={expandedGroup === group.key}
                        aria-controls={`lsh-mobile-group-${group.key}`}
                        className={`lsh-display relative inline-flex min-h-11 w-fit items-center py-2 text-left text-sm text-white/85 transition-colors after:w-0 hover:text-white ${NAV_RULE} [@media(hover:hover)]:hover:after:w-full`}
                      >
                        {group.label}
                      </button>
                    ) : (
                      <NavItem href={group.href} label={group.label} onNavigate={closeMenu} />
                    )}
                    {group.links.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => toggleGroup(group.key)}
                        aria-expanded={expandedGroup === group.key}
                        aria-controls={`lsh-mobile-group-${group.key}`}
                        aria-label={`${expandedGroup === group.key ? "Collapse" : "Expand"} ${group.label}`}
                        className="inline-flex h-11 w-11 shrink-0 items-center justify-center border border-white/20 text-white/85 transition-colors hover:border-white hover:text-white"
                      >
                        <ChevronDown
                          size={16}
                          aria-hidden="true"
                          className={`transition-transform duration-300 motion-reduce:transition-none ${
                            expandedGroup === group.key ? "rotate-180" : ""
                          }`}
                        />
                      </button>
                    ) : null}
                  </div>
                  {group.links.length > 0 ? (
                    <ul
                      id={`lsh-mobile-group-${group.key}`}
                      hidden={expandedGroup !== group.key}
                      inert={expandedGroup !== group.key}
                      className={
                        expandedGroup === group.key
                          ? "grid w-full gap-0.5 border-l border-white/15"
                          : "hidden"
                      }
                    >
                      {group.href === null ? null : (
                        <li>
                          <NavItem
                            href={group.href}
                            label={group.hubLabel ?? "Overview"}
                            variant="menu"
                            neverCurrent
                            onNavigate={closeMenu}
                          />
                        </li>
                      )}
                      {group.links.map((link) => (
                        <li
                          key={link.href}
                          className={
                            link.separated ? "mt-2 border-t border-white/15 pt-2" : undefined
                          }
                        >
                          <NavItem
                            href={link.href}
                            label={link.label}
                            external={link.external}
                            variant="menu"
                            onNavigate={closeMenu}
                          />
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ))}
              <div className="mt-2 grid justify-items-start gap-2 border-t border-white/15 pt-4">
                {UTILITY_NAV.map((link) => renderUtility(link, closeMenu))}
              </div>
            </div>
          </nav>
        ) : null}
      </header>

      <main id="lsh-main" tabIndex={-1}>
        {children}
      </main>
      <ScrollToTop />

      <footer className="border-t-4 border-[var(--lsh-brand-red)] bg-[var(--lsh-charcoal)] text-white">
        {/*
         * The supplier-logo band names brands the stores carry, on light
         * grey at the top of the footer. The label says carried, which the store pages
         * verify; it never says partners.
         */}
        <SupplierMarquee label="Brands carried across our stores" />
        <div className="mx-auto grid max-w-7xl gap-10 px-5 py-14 md:grid-cols-2 lg:grid-cols-[1.3fr_1fr_0.8fr_1fr] lg:px-8">
          <div>
            <Image
              src={brand.image}
              alt="LifeSupply Health"
              width={brand.imageWidth}
              height={brand.imageHeight}
              sizes="220px"
              className="h-7 w-auto"
            />
            {/*
             * What the group is, under the tagline (product owner,
             * 2026-09-12). It reads from the homepage standfirst rather
             * than holding a second copy, so the two cannot drift. It
             * followed the hero, then the panels' standfirst, as each in
             * turn stopped being a description of the group.
             */}
            <p className="mt-5 max-w-sm text-sm leading-6 text-white/70">
              {homepage.whoWeDo.paragraphs[0]}
            </p>
            {/*
             * Legal & Disclaimer (product owner, 2026-09-13): the currency
             * notice, which the bottom bar carried until then, and the
             * investor disclosure, under the same red header the other
             * columns use.
             */}
            <Eyebrow as="h2" tone="onDark" className="mt-8 text-sm">
              {brand.legalHeading}
            </Eyebrow>
            <p className="mt-4 max-w-sm text-sm leading-6 text-white/75">{brand.legalNotice}</p>
            <p className="mt-3 max-w-sm text-sm leading-6 text-white/75">{brand.investorNotice}</p>
          </div>
          <div>
            <Eyebrow as="h2" tone="onDark" className="text-sm">
              Operating brands
            </Eyebrow>
            <ul className="mt-4 grid justify-items-start gap-1.5">
              {OPERATING_BRANDS.map((record) => (
                <li key={record.key} className="grid">
                  <NavItem
                    href={record.canonicalUrl}
                    label={record.name}
                    external
                    attributes={measurementAttributes("brand_destination_click", {
                      brand: record.key,
                    })}
                  />
                  <span className="text-sm leading-5 text-white/70">{brandGeography(record)}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <Eyebrow as="h2" tone="onDark" className="text-sm">
              Explore
            </Eyebrow>
            <ul className="mt-4 grid justify-items-start gap-1">
              {[...LIFE_SUPPLY_NAVIGATION, ...FOOTER_SECTION_LINKS, ...UTILITY_NAV].map((item) => (
                <li key={item.href}>
                  <NavItem href={item.href} label={item.label} />
                </li>
              ))}
            </ul>
          </div>
          <div>
            <Eyebrow as="h2" tone="onDark" className="text-sm">
              Corporate office
            </Eyebrow>
            <address className="mt-4 text-sm not-italic leading-6 text-white/75">
              {brand.address.map((line) => (
                <span key={line} className="block">
                  {line}
                </span>
              ))}
            </address>
          </div>
        </div>
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 border-t border-white/10 px-5 py-5 text-sm text-white/75 lg:px-8">
          <span>© {new Date().getFullYear()} LifeSupply Health Inc.</span>
          <ul className="flex flex-wrap gap-x-5 gap-y-2">
            {LEGAL_NAV.map((link) => (
              <li key={link.href}>
                <NavItem href={link.href} label={link.label} />
              </li>
            ))}
          </ul>
          <span className="[&_a]:min-h-11 [&_a]:text-sm">
            <CommandCenterLoginLink variant="utility" />
          </span>
        </div>
      </footer>
    </div>
  );
}
