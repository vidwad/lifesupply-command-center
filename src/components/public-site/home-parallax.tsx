"use client";

import Image from "next/image";
import {
  motion,
  useMotionValue,
  useScroll,
  useSpring,
  useTransform,
  type MotionValue,
} from "motion/react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { HOME_SCENE, type HomeSceneLayerKey } from "@/lib/public-site/home-scene";

/*
 * The homepage as one scene seen through three depths (product owner,
 * 2026-12-11).
 *
 * The hero photograph is held in three plates (home-scene.ts): the loft, the
 * data displays and the figure. They sit in a viewport-high stage that stays
 * pinned behind the page while its sections scroll over it, and each plate
 * is moved by the page's scroll position at its own rate: the loft barely,
 * the displays more, the figure most. A fine pointer adds a few pixels of
 * the same separation. That difference in rate is the whole effect.
 *
 * Nothing here is content. The stage is hidden from assistive technology and
 * takes no pointer events; every word on the page is ordinary HTML above it.
 * The server render, the first client render, a visitor who prefers reduced
 * motion and a visitor who turns the motion off all get the same three
 * plates stacked still, with no transform on them at all.
 */

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const FINE_POINTER_QUERY = "(hover: hover) and (pointer: fine)";

function subscribeReducedMotion(onChange: () => void) {
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** True on the server and before hydration, so the first paint is the still one. */
function usePrefersStill() {
  return useSyncExternalStore(
    subscribeReducedMotion,
    () => window.matchMedia(REDUCED_MOTION_QUERY).matches,
    () => true,
  );
}

/*
 * The visitor's switch, kept outside React so every reader sees one value.
 * It lasts for the visit only and is written nowhere: the privacy page says
 * the site stores nothing a control can write, and this keeps that true.
 */
let wantedThisVisit = true;
const wantedListeners = new Set<() => void>();

function readWanted() {
  return wantedThisVisit;
}

function writeWanted(next: boolean) {
  wantedThisVisit = next;
  for (const listener of wantedListeners) listener();
}

function subscribeWanted(onChange: () => void) {
  wantedListeners.add(onChange);
  return () => {
    wantedListeners.delete(onChange);
  };
}

interface SceneMotion {
  /** The visitor's own switch; the system preference is applied on top of it. */
  wanted: boolean;
  /** Whether the plates are actually moving. */
  active: boolean;
  /** False when the system preference already holds the scene still. */
  available: boolean;
  toggle: () => void;
}

const SceneMotionContext = createContext<SceneMotion>({
  wanted: true,
  active: false,
  available: false,
  toggle: () => {},
});

/**
 * How each plate travels over the length of the page. `scale` and the two
 * offsets (percent of the plate) are read at five evenly spaced points of
 * the scroll; `pointer` is the most a fine pointer can add, in pixels.
 */
const STOPS = [0, 0.25, 0.5, 0.75, 1];
const CAMERA: Record<
  HomeSceneLayerKey,
  { scale: number[]; x: number[]; y: number[]; opacity: number[]; pointer: number }
> = {
  far: {
    scale: [1, 1.06, 1.12, 1.18, 1.24],
    x: [0, 0, 0, 0, 0],
    y: [0, -1.5, -3, -4, -5],
    opacity: [1, 1, 1, 1, 1],
    pointer: 8,
  },
  mid: {
    scale: [1, 1.1, 1.2, 1.3, 1.4],
    x: [0, 5, 2, -4, -8],
    y: [0, -4, -8, -11, -14],
    opacity: [0.9, 1, 0.78, 0.62, 0.5],
    pointer: 18,
  },
  near: {
    scale: [1, 1.16, 1.34, 1.52, 1.7],
    x: [0, 5, 10, 14, 18],
    y: [0, -2, -4, -6, -8],
    opacity: [1, 0.82, 0.56, 0.4, 0.3],
    pointer: 34,
  },
};

/**
 * Where each plate's subject sits, so a portrait crop keeps it in frame. The
 * interior is also drawn at 60% over the stage's black, so the two plates of
 * light read over it as they did in the original double exposure.
 */
const POSITION: Record<HomeSceneLayerKey, string> = {
  far: "object-[60%_50%] lg:object-center",
  mid: "object-[34%_50%] lg:object-center",
  near: "object-[80%_50%] lg:object-center",
};

function ScenePlate({
  layer,
  progress,
  pointerX,
  pointerY,
  active,
}: {
  layer: HomeSceneLayerKey;
  progress: MotionValue<number>;
  pointerX: MotionValue<number>;
  pointerY: MotionValue<number>;
  active: boolean;
}) {
  const plate = HOME_SCENE[layer];
  const camera = CAMERA[layer];
  const scale = useTransform(progress, STOPS, camera.scale);
  const opacity = useTransform(progress, STOPS, camera.opacity);
  const travelX = useTransform(progress, STOPS, camera.x);
  const travelY = useTransform(progress, STOPS, camera.y);
  const x = useTransform(
    [travelX, pointerX],
    ([travel, pointer]: number[]) =>
      `calc(${travel!.toFixed(3)}% + ${(-pointer! * camera.pointer).toFixed(2)}px)`,
  );
  const y = useTransform(
    [travelY, pointerY],
    ([travel, pointer]: number[]) =>
      `calc(${travel!.toFixed(3)}% + ${(-pointer! * camera.pointer * 0.6).toFixed(2)}px)`,
  );
  return (
    <motion.div
      aria-hidden="true"
      data-scene-layer={layer}
      style={active ? { scale, x, y, opacity } : undefined}
      className={`absolute inset-[-6%] ${plate.blend === "screen" ? "mix-blend-screen" : ""} ${
        active ? "will-change-transform" : ""
      }`}
    >
      <Image
        src={plate.src}
        alt=""
        fill
        // All three are in the first view on every screen, so none waits to
        // be scrolled to. A lazy plate does not hold the load event, and a
        // navigation that left before it finished could abort it mid-request.
        priority
        sizes="(min-width: 1024px) 112vw, 200vw"
        className={`object-cover ${POSITION[layer]} ${layer === "far" ? "opacity-60" : ""}`}
        draggable={false}
      />
    </motion.div>
  );
}

/**
 * The pinned stage and the page that scrolls over it. Children are the
 * homepage's sections, rendered on the server and passed through unchanged.
 */
export function HomeParallax({
  children,
  rail,
}: {
  children: React.ReactNode;
  /** The section index (SceneRail), pinned over the stage beside the page. */
  rail?: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const prefersStill = usePrefersStill();
  const wanted = useSyncExternalStore(subscribeWanted, readWanted, () => true);
  const toggle = useCallback(() => writeWanted(!readWanted()), []);

  const active = wanted && !prefersStill;
  const context = useMemo<SceneMotion>(
    () => ({ wanted, active, available: !prefersStill, toggle }),
    [wanted, active, prefersStill, toggle],
  );

  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end end"] });
  const progress = useSpring(scrollYProgress, { stiffness: 120, damping: 28, mass: 0.4 });

  const rawX = useMotionValue(0);
  const rawY = useMotionValue(0);
  const pointerX = useSpring(rawX, { stiffness: 60, damping: 18 });
  const pointerY = useSpring(rawY, { stiffness: 60, damping: 18 });

  useEffect(() => {
    if (!active || !window.matchMedia(FINE_POINTER_QUERY).matches) {
      rawX.set(0);
      rawY.set(0);
      return;
    }
    const onMove = (event: PointerEvent) => {
      rawX.set(event.clientX / window.innerWidth - 0.5);
      rawY.set(event.clientY / window.innerHeight - 0.5);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, [active, rawX, rawY]);

  // The scene dims a little as the page descends, so long copy stays easy.
  const veil = useTransform(progress, [0, 0.2, 1], [0, 0.12, 0.28]);
  const glow = useTransform(progress, [0, 0.5, 1], [0.55, 0.9, 0.7]);

  return (
    <SceneMotionContext.Provider value={context}>
      <div
        ref={ref}
        data-home-parallax
        data-scene-motion={active ? "on" : "off"}
        className="lsh-home-parallax relative isolate bg-[var(--lsh-ink)] text-white"
      >
        <div
          aria-hidden="true"
          data-home-scene
          className="pointer-events-none sticky top-0 z-0 h-[100svh] overflow-hidden"
        >
          {(["far", "mid", "near"] as const).map((layer) => (
            <ScenePlate
              key={layer}
              layer={layer}
              progress={progress}
              pointerX={pointerX}
              pointerY={pointerY}
              active={active}
            />
          ))}
          <motion.span
            className="lsh-home-scene-glow absolute inset-0"
            style={active ? { opacity: glow } : undefined}
          />
          <span className="lsh-home-scene-grade absolute inset-0" />
          <motion.span
            className="absolute inset-0 bg-black"
            style={active ? { opacity: veil } : { opacity: 0.2 }}
          />
          {active ? (
            <motion.span
              data-scene-progress
              className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-[var(--lsh-brand-red)]"
              style={{ scaleX: progress }}
            />
          ) : null}
        </div>
        {rail}
        <div className="relative z-10 -mt-[100svh]">{children}</div>
      </div>
    </SceneMotionContext.Provider>
  );
}

/**
 * The visitor's own switch for the scene, in the manner of a pause control.
 * It is not offered when the system preference already holds the scene still.
 */
export function SceneMotionToggle({ className = "" }: { className?: string }) {
  const { wanted, available, toggle } = useContext(SceneMotionContext);
  if (!available) return null;
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={wanted}
      data-scene-toggle
      className={`lsh-display inline-flex min-h-11 items-center gap-2.5 bg-black/80 px-3.5 text-xs text-white transition-colors hover:bg-black ${className}`.trim()}
    >
      <span aria-hidden="true" className="flex h-3 w-3 items-center justify-center gap-[3px]">
        {wanted ? (
          <>
            <span className="h-3 w-[3px] bg-current" />
            <span className="h-3 w-[3px] bg-current" />
          </>
        ) : (
          <span className="h-0 w-0 border-y-[6px] border-l-[10px] border-y-transparent border-l-current" />
        )}
      </span>
      {/* The pressed state carries on and off; the name itself does not change. */}
      Background motion
      <span aria-hidden="true">{wanted ? "on" : "off"}</span>
    </button>
  );
}

export interface SceneRailItem {
  /** The id of the section the entry jumps to. */
  id: string;
  /** The section's own eyebrow, reused as the entry's name. */
  label: string;
}

/**
 * A numbered index of the page's sections, pinned to the right edge on very
 * wide screens where the page leaves a margin for it. Each entry is a link
 * to a section that is already on the page; the current one is marked.
 */
export function SceneRail({ items }: { items: readonly SceneRailItem[] }) {
  const [current, setCurrent] = useState(items[0]?.id ?? "");

  useEffect(() => {
    const sections = items
      .map((item) => document.getElementById(item.id))
      .filter((element): element is HTMLElement => element !== null);
    if (sections.length === 0) return;
    let frame = 0;
    // The current section is the last one whose top has passed the middle of
    // the viewport; at the foot of the page it is the last section, which is
    // too short ever to reach the middle.
    const measure = () => {
      frame = 0;
      const atFoot =
        window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
      let next = sections[0]!;
      for (const section of sections)
        if (section.getBoundingClientRect().top <= window.innerHeight * 0.5) next = section;
      setCurrent(atFoot ? sections[sections.length - 1]!.id : next.id);
    };
    const onScroll = () => {
      if (frame === 0) frame = window.requestAnimationFrame(measure);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    onScroll();
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, [items]);

  return (
    <nav
      aria-label="On this page"
      data-scene-rail
      className="pointer-events-none sticky top-0 z-20 -mt-[100svh] hidden h-[100svh] items-center justify-end pr-6 min-[1720px]:flex"
    >
      <ol className="pointer-events-auto flex flex-col bg-black/75 px-3 py-1">
        {items.map((item, index) => {
          const isCurrent = item.id === current;
          return (
            <li key={item.id}>
              <a
                href={`#${item.id}`}
                aria-current={isCurrent ? "location" : undefined}
                className="group flex min-h-11 items-center justify-end gap-3"
              >
                <span
                  className={`lsh-display text-[11px] transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none ${
                    isCurrent ? "text-white opacity-100" : "text-white opacity-0"
                  }`}
                >
                  {item.label}
                </span>
                <span
                  aria-hidden="true"
                  className={`lsh-display text-[11px] tabular-nums ${isCurrent ? "text-white" : "text-white/85"}`}
                >
                  {String(index + 1).padStart(2, "0")}
                </span>
                <span
                  aria-hidden="true"
                  className={`h-px transition-all duration-300 motion-reduce:transition-none ${
                    isCurrent ? "w-10 bg-[var(--lsh-red-on-ink)]" : "w-5 bg-white/60"
                  }`}
                />
              </a>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
