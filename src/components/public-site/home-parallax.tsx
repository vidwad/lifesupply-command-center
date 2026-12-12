"use client";

import Image from "next/image";
import { preload } from "react-dom";
import {
  motion,
  useMotionValue,
  useMotionValueEvent,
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

import {
  HOME_SCENE,
  HOME_SCENE_CAMERA,
  HOME_SCENE_STOPS,
  type HomeSceneLayerKey,
} from "@/lib/public-site/home-scene";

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
 * Where the browser can drive an animation from the scroll position itself,
 * the stylesheet moves the plates (globals.css, `lsh-scene-*`), on the
 * compositor and in step with the page; elsewhere script applies the same
 * figures. No plate uses a blend mode: the two upper ones are white with
 * the picture in their alpha channel (home-scene.ts).
 *
 * A mouse wheel moves a page in notches, and plates that follow the page
 * exactly follow the notches too. So where there is a mouse, the wheel's
 * travel is eased (useEasedWheel): each notch glides to rest, and the page
 * and its plates glide together. Everything but the wheel (touch, keys,
 * the scrollbar, links) is left to the browser.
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

function subscribeFinePointer(onChange: () => void) {
  const query = window.matchMedia(FINE_POINTER_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** A mouse or trackpad that can hover. False on the server and on touch screens. */
function useFinePointer() {
  return useSyncExternalStore(
    subscribeFinePointer,
    () => window.matchMedia(FINE_POINTER_QUERY).matches,
    () => false,
  );
}

/*
 * How much of the remaining distance a wheel scroll covers in a sixtieth of
 * a second. About a tenth: a notch is most of the way there in a third of a
 * second and at rest within about one.
 */
const WHEEL_EASE = 0.11;

/**
 * Eases wheel scrolling while `enabled`, and says whether it is doing so.
 * The library is fetched only then, so a phone never downloads it, and it is
 * taken down again when the scene is switched off or the page is left. If
 * it cannot be fetched the wheel simply stays the browser's own.
 *
 * Only the wheel is eased. A glide lasts most of a second and rewrites the
 * page's position on every frame, so left alone it would undo anything else
 * that moved the page meanwhile: a key, focus moving to a link off screen, a
 * press on Back to top or on a link to a section. So the glide stops at the
 * first key or press and the browser does what it would have done. A wheel
 * turned with Shift held is left alone as well, and so is a scrollable box
 * inside the page. Nothing is stored.
 */
function useEasedWheel(enabled: boolean) {
  const [running, setRunning] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let stop: (() => void) | undefined;
    import("lenis")
      .then(({ default: Lenis }) => {
        if (cancelled) return;
        const lenis = new Lenis({
          lerp: WHEEL_EASE,
          autoRaf: true,
          allowNestedScroll: true,
          virtualScroll: ({ event }) => !event.shiftKey,
        });
        // Stopping drops the glide where the page now is; starting again
        // leaves the next turn of the wheel eased as before.
        const yieldToBrowser = () => {
          lenis.stop();
          lenis.start();
        };
        const early = { capture: true } as const;
        window.addEventListener("keydown", yieldToBrowser, early);
        window.addEventListener("pointerdown", yieldToBrowser, early);
        stop = () => {
          window.removeEventListener("keydown", yieldToBrowser, early);
          window.removeEventListener("pointerdown", yieldToBrowser, early);
          lenis.destroy();
        };
        setRunning(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      stop?.();
      setRunning(false);
    };
  }, [enabled]);
  return running;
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

const STOPS = [...HOME_SCENE_STOPS];

/*
 * Who moves the plates. Where the browser can run an animation from the
 * scroll position itself (a view timeline), the stylesheet does it: the
 * plates then move on the compositor in step with the page, with no script
 * between a scroll and a frame. Elsewhere the same figures are applied from
 * script, as the first version did everywhere.
 */
const SCROLL_TIMELINE_SUPPORT = "animation-timeline: view()";

function useSceneDriver(): "css" | "script" {
  return useSyncExternalStore(
    () => () => {},
    () => (typeof CSS !== "undefined" && CSS.supports(SCROLL_TIMELINE_SUPPORT) ? "css" : "script"),
    () => "css",
  );
}

/**
 * Feeds the page's scroll position to the plates when script is moving
 * them. Mounted only then: under the stylesheet nothing reads the position,
 * so nothing subscribes to the scroll. The position is sprung so a plate
 * settles instead of stepping, unless the wheel is already eased, when a
 * second easing would only make the plates trail the page.
 */
function ScriptedProgress({
  target,
  into,
  eased,
}: {
  target: React.RefObject<HTMLDivElement | null>;
  into: MotionValue<number>;
  eased: boolean;
}) {
  const { scrollYProgress } = useScroll({ target, offset: ["start start", "end end"] });
  const sprung = useSpring(scrollYProgress, { stiffness: 120, damping: 28, mass: 0.4 });
  const source = eased ? scrollYProgress : sprung;
  useEffect(() => {
    into.set(source.get());
  }, [into, source]);
  useMotionValueEvent(source, "change", (value) => into.set(value));
  return null;
}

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
  driver,
}: {
  layer: HomeSceneLayerKey;
  progress: MotionValue<number>;
  pointerX: MotionValue<number>;
  pointerY: MotionValue<number>;
  active: boolean;
  driver: "css" | "script";
}) {
  const plate = HOME_SCENE[layer];
  const camera = HOME_SCENE_CAMERA[layer];
  // The plates of light are fetched with the page, as the interior is. The
  // hint names AVIF, so a browser that cannot read it skips the hint.
  if (plate.kind === "light") preload(plate.src, { as: "image", type: "image/avif" });
  const scale = useTransform(progress, STOPS, [...camera.scale]);
  const opacity = useTransform(progress, STOPS, [...camera.opacity]);
  const travelX = useTransform(progress, STOPS, [...camera.x]);
  const travelY = useTransform(progress, STOPS, [...camera.y]);
  const x = useTransform(travelX, (travel) => `${travel.toFixed(3)}%`);
  const y = useTransform(travelY, (travel) => `${travel.toFixed(3)}%`);
  const nudgeX = useTransform(pointerX, (pointer) => -pointer * camera.pointer);
  const nudgeY = useTransform(pointerY, (pointer) => -pointer * camera.pointer * 0.6);
  return (
    // The outer box carries the pointer's few pixels; the inner one carries
    // the scroll, from the stylesheet or from script. Kept apart so the two
    // never write the same property.
    <motion.div
      aria-hidden="true"
      data-scene-nudge={layer}
      style={active ? { x: nudgeX, y: nudgeY } : undefined}
      className="absolute inset-[-6%]"
    >
      <motion.div
        // Keyed on who is writing: when script stops (the visitor's switch),
        // the element is made afresh, so nothing script last wrote stays on it.
        key={active && driver === "script" ? "scripted" : "plain"}
        aria-hidden="true"
        data-scene-layer={layer}
        style={active && driver === "script" ? { scale, x, y, opacity } : undefined}
        className={`absolute inset-0 ${active ? "will-change-transform" : ""}`}
      >
        {plate.kind === "base" ? (
          <Image
            src={plate.src}
            alt=""
            fill
            // All three plates are in the first view on every screen, so none
            // waits to be scrolled to.
            priority
            // On a narrow screen the interior sits at 60% under a scrim, so a
            // viewport-wide file is enough; it is not sharpened for the crop.
            sizes="(min-width: 1024px) 112vw, 100vw"
            className={`object-cover ${POSITION[layer]} opacity-60`}
            draggable={false}
          />
        ) : (
          // A plate of light is served as its own file (home-scene.ts): AVIF,
          // or the WebP fallback where AVIF is not understood.
          <picture>
            <source srcSet={plate.src} type="image/avif" />
            {/* A plain element on purpose: the optimizer would re-encode this plate's alpha at four times the weight. */}
            <img
              src={plate.fallback.src}
              width={plate.fallback.width}
              height={plate.fallback.height}
              alt=""
              loading="eager"
              decoding="async"
              className={`absolute inset-0 h-full w-full object-cover ${POSITION[layer]}`}
              draggable={false}
            />
          </picture>
        )}
      </motion.div>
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
  const driver = useSceneDriver();
  const scripted = active && driver === "script";
  const context = useMemo<SceneMotion>(
    () => ({ wanted, active, available: !prefersStill, toggle }),
    [wanted, active, prefersStill, toggle],
  );

  const finePointer = useFinePointer();
  const easedWheel = useEasedWheel(active && finePointer);

  // Written only while script moves the plates (ScriptedProgress).
  const progress = useMotionValue(0);

  const rawX = useMotionValue(0);
  const rawY = useMotionValue(0);
  const pointerX = useSpring(rawX, { stiffness: 60, damping: 18 });
  const pointerY = useSpring(rawY, { stiffness: 60, damping: 18 });

  useEffect(() => {
    if (!active || !finePointer) {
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
  }, [active, finePointer, rawX, rawY]);

  // The scene dims a little as the page descends, so long copy stays easy.
  const veil = useTransform(progress, [0, 0.2, 1], [0, 0.12, 0.28]);
  const glow = useTransform(progress, [0, 0.5, 1], [0.55, 0.9, 0.7]);

  return (
    <SceneMotionContext.Provider value={context}>
      <div
        ref={ref}
        data-home-parallax
        data-scene-motion={active ? "on" : "off"}
        data-scene-driver={driver}
        data-scene-wheel={easedWheel ? "eased" : "native"}
        className="lsh-home-parallax relative isolate bg-[var(--lsh-ink)] text-white"
      >
        {scripted ? <ScriptedProgress target={ref} into={progress} eased={easedWheel} /> : null}
        <div
          aria-hidden="true"
          data-home-scene
          // The largest viewport height, not the smallest: on a phone the
          // address bar slides away as the page scrolls, and a stage sized
          // for the bar's presence would leave a strip uncovered below it.
          className="pointer-events-none sticky top-0 z-0 h-[100lvh] overflow-hidden"
        >
          {(["far", "mid", "near"] as const).map((layer) => (
            <ScenePlate
              key={layer}
              layer={layer}
              progress={progress}
              pointerX={pointerX}
              pointerY={pointerY}
              active={active}
              driver={driver}
            />
          ))}
          <motion.span
            key={scripted ? "glow-scripted" : "glow-plain"}
            data-scene-glow
            className="lsh-home-scene-glow absolute inset-0"
            style={scripted ? { opacity: glow } : undefined}
          />
          <span className="lsh-home-scene-grade absolute inset-0" />
          <motion.span
            key={scripted ? "veil-scripted" : "veil-plain"}
            data-scene-veil
            className="lsh-home-scene-veil absolute inset-0 bg-black"
            style={scripted ? { opacity: veil } : undefined}
          />
          {active ? (
            <motion.span
              data-scene-progress
              className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-[var(--lsh-brand-red)]"
              style={scripted ? { scaleX: progress } : undefined}
            />
          ) : null}
        </div>
        {rail}
        <div className="relative z-10 -mt-[100lvh]">{children}</div>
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
      className="pointer-events-none sticky top-0 z-20 -mt-[100lvh] hidden h-[100lvh] items-center justify-end pr-6 min-[1720px]:flex"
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
