"use client";

import { motion, useScroll, useTransform } from "motion/react";
import { useRef, useSyncExternalStore } from "react";

const query = "(prefers-reduced-motion: reduce)";
const subscribe = (onChange: () => void) => {
  const media = window.matchMedia(query);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
};

/** A small scroll-driven offset on decorative photography, never on reading content. */
export function PhotoDepth({ children }: { children: React.ReactNode }) {
  const reduce = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => true,
  );
  const ref = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start end", "end start"] });
  const y = useTransform(scrollYProgress, [0, 1], [-32, 32]);
  return (
    <motion.div
      ref={ref}
      aria-hidden="true"
      data-photo-depth
      data-public-motion="photo-depth"
      className="absolute inset-x-0 top-[-30%] h-[160%]"
      style={{ y: reduce ? 0 : y }}
    >
      {children}
    </motion.div>
  );
}
