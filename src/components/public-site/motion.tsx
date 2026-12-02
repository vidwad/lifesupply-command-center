"use client";

/**
 * Motion primitives for the public LifeSupply site.
 *
 * Adapted from 21st.dev components, re-cut on the brand tokens and with one
 * rule they do not all carry: every animation collapses to its final state
 * for visitors who prefer reduced motion, so nothing here is ever the only
 * way to reach content.
 *
 *   Reveal / Stagger / StaggerItem   ibelick "In view" (motion useInView)
 *   CountUp                          danielpetho "Number Ticker"
 *   GrowBar                          a chart bar that grows in when seen
 *   SpotlightCard                    preetsuthar17 "Spotlight Card"
 *   ScrollBeam                       Aceternity "Timeline" beam
 *
 * Colour is expressed only through the --lsh-* tokens or rgba(); the
 * boundary canaries reject raw hex in public components.
 */
import {
  animate,
  motion,
  useInView,
  useMotionValue,
  useReducedMotion,
  useScroll,
  useTransform,
  type Transition,
  type Variants,
} from "motion/react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

const EASE: Transition["ease"] = [0.23, 1, 0.32, 1];

/**
 * Reduced motion collapses every entrance to its final state instantly.
 *
 * The primitives always render their "hidden" variant first, on the server
 * and on the client alike, so hydration matches; the preference then decides
 * the transition (instant) and the trigger (mount, not scroll), so every
 * section is fully opaque without scrolling. Dropping the variants for reduced-motion visitors
 * instead (the first build) left the server's hidden styles on the elements
 * after hydration, and the content never appeared for them.
 */
const INSTANT: Transition = { duration: 0 };
/** Reduced motion: everything becomes visible on mount, without scrolling. */
const IMMEDIATE = { animate: "visible" } as const;
const IN_VIEW_REVEAL = {
  whileInView: "visible",
  viewport: { once: true, margin: "0px 0px -80px 0px" },
} as const;
const IN_VIEW_STAGGER = {
  whileInView: "visible",
  viewport: { once: true, margin: "0px 0px -60px 0px" },
} as const;

/**
 * Entrances rise. They never fade and never blur.
 *
 * They used to fade. framer-motion writes the `initial` variant into the
 * server-rendered HTML, so an entrance that starts at `opacity: 0` ships a
 * page whose body is invisible until JavaScript runs — which is what round
 * four found in the hero and fixed there with a CSS entrance. The same defect
 * was still in every scroll-revealed section on every page: with JavaScript
 * disabled, `/clinic-solutions` rendered a header, a hero and nothing else
 * (page redesign, 2026-09-10).
 *
 * Animating transform only leaves the content legible at the first frame and
 * makes the motion decoration on top of it, so nothing on the site now
 * depends on a script finishing in order to be read.
 */
const rise: Variants = {
  hidden: { y: 16 },
  visible: { y: 0 },
};

/** Reading rhythm differs from graphic choreography; navigation stays unchanged. */
const PACES = {
  standard: { duration: 0.42, item: 0.36, stagger: 0.06 },
  editorial: { duration: 0.55, item: 0.48, stagger: 0.08 },
  graphic: { duration: 0.7, item: 0.6, stagger: 0.12 },
} as const;
type MotionPace = keyof typeof PACES;

/** Rise once in view; text is always fully visible, including without JavaScript. */
export function Reveal({
  children,
  delay = 0,
  className,
  as = "div",
  pace = "standard",
}: {
  children: React.ReactNode;
  delay?: number;
  className?: string;
  as?: "div" | "section" | "li" | "article";
  pace?: MotionPace;
}) {
  const reduce = useReducedMotion();
  const Tag = motion[as];
  return (
    <Tag
      data-public-motion="reveal"
      className={className}
      variants={rise}
      initial="hidden"
      {...(reduce ? IMMEDIATE : IN_VIEW_REVEAL)}
      transition={
        reduce
          ? INSTANT
          : { duration: PACES[pace].duration, ease: EASE, delay: Math.min(delay, 0.18) }
      }
    >
      {children}
    </Tag>
  );
}

/*
 * `Enter` and `HeroTitle` were removed in round four, change 2.
 *
 * Both gave their content an initial opacity of zero, and framer-motion writes
 * an initial style into the server-rendered HTML, so the hero headline, its
 * supporting sentence and both actions were invisible until JavaScript ran.
 * The hero entrance is now `.lsh-enter` in globals.css: transform only, no
 * opacity, no JavaScript, and nothing to finish before the page can be read.
 */

const staggerParentInstant: Variants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0, delayChildren: 0 } },
};

/** A list or grid whose children (StaggerItem) enter one after another. */
export function Stagger({
  children,
  className,
  as = "div",
  pace = "standard",
  sequence,
}: {
  children: React.ReactNode;
  className?: string;
  /**
   * `ol` for a sequence whose order carries meaning, such as numbered steps;
   * `dl` for a set of labelled facts.
   */
  as?: "div" | "ul" | "ol" | "dl";
  pace?: MotionPace;
  sequence?: "execution" | "development";
}) {
  const reduce = useReducedMotion();
  const Tag = motion[as];
  return (
    <Tag
      data-public-motion="stagger"
      data-execution-sequence={sequence === "execution" || undefined}
      data-development-sequence={sequence === "development" || undefined}
      className={className}
      variants={
        reduce
          ? staggerParentInstant
          : {
              hidden: {},
              visible: { transition: { staggerChildren: PACES[pace].stagger, delayChildren: 0 } },
            }
      }
      initial="hidden"
      {...(reduce ? IMMEDIATE : IN_VIEW_STAGGER)}
    >
      {children}
    </Tag>
  );
}

export function StaggerItem({
  children,
  className,
  as = "div",
  pace = "standard",
}: {
  children: React.ReactNode;
  className?: string;
  as?: "div" | "li" | "article";
  pace?: MotionPace;
}) {
  const reduce = useReducedMotion();
  const Tag = motion[as];
  return (
    <Tag
      data-public-motion="item"
      className={className}
      variants={rise}
      transition={reduce ? INSTANT : { duration: PACES[pace].item, ease: EASE }}
    >
      {children}
    </Tag>
  );
}

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const subscribeReducedMotion = (onChange: () => void) => {
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

/**
 * The reduced-motion preference as a hydration-safe value. `useReducedMotion`
 * from the motion package is null on the server and already true on a
 * reduced-motion client's first render, so a component whose markup depends
 * on it hydrates against different text (React #418). The server snapshot
 * here is "reduced", so the server and the first client render agree, and
 * React re-renders synchronously with the real preference afterwards.
 */
function useHydratedReducedMotion() {
  return useSyncExternalStore(
    subscribeReducedMotion,
    () => window.matchMedia(REDUCED_MOTION_QUERY).matches,
    () => true,
  );
}

/** "$6.75M" → { prefix: "$", value: 6.75, decimals: 2, suffix: "M" }; "50,000+" keeps its grouping. */
function parseFigure(raw: string) {
  const match = raw.match(/^([^\d]*)(\d[\d,]*(?:\.\d+)?)(.*)$/);
  if (!match) return null;
  const [, prefix, digits, suffix] = match;
  const decimals = digits?.split(".")[1]?.length ?? 0;
  return {
    prefix: prefix ?? "",
    value: Number(digits?.replace(/,/g, "")),
    decimals,
    grouped: (digits ?? "").includes(","),
    suffix: suffix ?? "",
  };
}

/**
 * A figure that counts up from zero the first time it scrolls into view.
 * The formatted string is the same text the content model holds, so what the
 * visitor ends on is exactly what was approved. The server, a visitor without
 * JavaScript, a reduced-motion visitor, and a figure the parser does not
 * understand all get the approved text at once: the count starts only once
 * the figure is on screen on a client that welcomes motion, so reading the
 * page never waits for an animation (product owner, 2026-09-13).
 */
export function CountUp({
  value,
  className,
  suffixClassName,
  delay = 0,
}: {
  value: string;
  className?: string;
  /** Styles the unit or sign after the digits ("+", "M", "K") separately from the digits. */
  suffixClassName?: string;
  delay?: number;
}) {
  const reduce = useHydratedReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: "0px 0px -40px 0px" });
  const parsed = parseFigure(value);
  const count = useMotionValue(0);
  const decimals = parsed?.decimals ?? 0;
  const grouped = parsed?.grouped ?? false;
  const text = useTransform(count, (latest) => {
    // Compact million figures need intermediate precision, but finish on the
    // exact approved spelling rather than leaving a new decimal in the claim.
    if (parsed && parsed.value < 10 && latest < parsed.value && decimals === 0) {
      return latest.toFixed(1);
    }
    return grouped && decimals === 0
      ? Math.round(latest).toLocaleString("en-CA")
      : latest.toFixed(decimals);
  });

  const finalVisual = parsed ? (
    <>
      {value.slice(0, value.length - parsed.suffix.length)}
      {parsed.suffix ? <span className={suffixClassName}>{parsed.suffix}</span> : null}
    </>
  ) : (
    value
  );

  useEffect(() => {
    if (!inView || !parsed) return;
    if (reduce) {
      count.set(parsed.value);
      return;
    }
    const controls = animate(count, parsed.value, {
      duration: 1.45,
      delay: Math.min(delay, 0.24),
      ease: EASE,
    });
    return () => controls.stop();
    // `parsed` is derived from `value`, which is the only input that matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inView, value, reduce, delay]);

  // Until the figure is in view the approved text stands, on the server and
  // on the client alike; the counter takes over only when the count starts.
  if (!parsed || reduce || !inView) {
    return (
      <span ref={ref} data-count-up data-counter-value={value} className={className}>
        <span data-stat="figure" className="sr-only">
          {value}
        </span>
        <span data-counter-visual aria-hidden="true">
          {finalVisual}
        </span>
      </span>
    );
  }
  return (
    <span
      ref={ref}
      data-count-up
      data-counter-value={value}
      className={`tabular-nums ${className ?? ""}`.trim()}
    >
      <span data-stat="figure" className="sr-only">
        {value}
      </span>
      <span data-counter-visual aria-hidden="true">
        {parsed.prefix}
        <motion.span>{text}</motion.span>
        {parsed.suffix ? <span className={suffixClassName}>{parsed.suffix}</span> : null}
      </span>
    </span>
  );
}

/** True once React has hydrated on the client; false on the server and during hydration. */
function useHydrated() {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
}

/**
 * A chart bar that grows from the left the first time it scrolls into view
 * (product owner, 2026-09-13). The server and the first client render draw
 * the bar at its full length, so a visitor without JavaScript, and every
 * search engine, sees the chart complete; once hydrated, a bar that is not
 * yet on screen collapses and grows when it arrives. Reduced motion keeps
 * every bar at full length. The bar is decorative: its value is the text
 * beside it, which never moves.
 */
export function GrowBar({
  width,
  delay = 0,
  className,
}: {
  /** The bar's length as a CSS width, a share of its track. */
  width: string;
  /** Seconds after the bar is seen before it starts to grow. */
  delay?: number;
  className?: string;
}) {
  const reduce = useHydratedReducedMotion();
  const hydrated = useHydrated();
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: "0px 0px -40px 0px" });
  const grown = !hydrated || reduce || inView;
  return (
    <span
      ref={ref}
      aria-hidden="true"
      className={className}
      style={{
        width,
        transformOrigin: "left center",
        transform: grown ? "scaleX(1)" : "scaleX(0)",
        transition:
          hydrated && !reduce && grown
            ? `transform 0.9s cubic-bezier(0.23, 1, 0.32, 1) ${delay}s`
            : "none",
      }}
    />
  );
}

/**
 * A card with a red spotlight that follows the pointer. The glow is a
 * pointer-only flourish on top of the .lsh-lift hover state, so keyboard and
 * touch visitors lose nothing; the card's own border and shadow still answer.
 */
export function SpotlightCard({
  children,
  className = "",
  as: Tag = "div",
}: {
  children: React.ReactNode;
  className?: string;
  as?: "div" | "article";
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [opacity, setOpacity] = useState(0);

  const onMouseMove = (event: React.MouseEvent) => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    setPosition({ x: event.clientX - rect.left, y: event.clientY - rect.top });
  };

  return (
    <Tag
      ref={ref}
      onMouseMove={onMouseMove}
      onMouseEnter={() => setOpacity(1)}
      onMouseLeave={() => setOpacity(0)}
      className={`relative overflow-hidden ${className}`.trim()}
    >
      <div
        className="pointer-events-none absolute inset-0 transition-opacity duration-500 ease-out"
        aria-hidden="true"
        style={{
          opacity,
          background: `radial-gradient(360px circle at ${position.x}px ${position.y}px, rgba(222,0,0,0.14), transparent 70%)`,
        }}
      />
      <div className="relative">{children}</div>
    </Tag>
  );
}

/**
 * A vertical rule beside a list that fills in brand red as the visitor
 * scrolls through it. Scale-based, so it needs no measurement of the list.
 */
export function ScrollBeam({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const reduce = useHydratedReducedMotion();
  const hydrated = useHydrated();
  const ref = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start 75%", "end 55%"] });
  const scaleY = useTransform(scrollYProgress, [0, 1], [0, 1]);
  return (
    <div ref={ref} data-reading-timeline className={`relative ${className}`.trim()}>
      <div className="absolute bottom-0 left-0 top-0 w-0.5 bg-[var(--lsh-rule)]" aria-hidden="true">
        <motion.div
          data-public-motion="reading-beam"
          className="absolute inset-0 origin-top bg-[var(--lsh-brand-red)]"
          style={{ scaleY: !hydrated || reduce ? 1 : scaleY }}
        />
      </div>
      {children}
    </div>
  );
}
