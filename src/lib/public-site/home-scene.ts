/**
 * The homepage scene: the hero photograph in three depth layers (product
 * owner, 2026-12-11).
 *
 * The homepage hero has been the prior site's double-exposure photograph
 * since 2026-09-12 (`legacy-bands.ts`, `data`): a loft interior, a wall of
 * data displays, and a woman in profile holding a cup. The product owner
 * asked for that same picture, improved, behind a layered parallax page. An
 * image model re-rendered it from the registered photograph as three plates
 * that stack back into the original composition: the interior alone, the
 * displays alone, and the figure alone. The two upper plates are plates of
 * light: each is stored as white whose alpha channel is the picture. White
 * drawn at alpha g over a base b gives b(1 - g) + g, which is exactly what a
 * screen blend of the greyscale picture g over b gives, so the double
 * exposure of the original is kept without asking the browser for a blend
 * mode on every frame (2026-12-12; the first version used the blend).
 *
 * The method is exact; these files are not pixel-for-pixel the first
 * version's. When they were re-encoded the black point of each picture was
 * lifted by about ten levels of 255, so the faint grain in its dark areas
 * became fully transparent, and the plates went from 2400 to 1920 wide. The
 * stage as a whole measures about three levels darker on average (under one
 * per cent of the range, eleven at the 99th percentile), with no fringe,
 * halo or banding found on review.
 *
 * All three are decorative. The scene is hidden from assistive technology,
 * carries no copy, and is never evidence of a LifeSupply premises, system,
 * employee or customer: the figure is a newly rendered face after the stock
 * model in the original photograph, in the same plain zip jacket, with no
 * medical item on her.
 */
export interface HomeSceneLayer {
  src: string;
  /** What the plate shows, for the register; never rendered. */
  description: string;
  width: number;
  height: number;
  /** `base` is the opaque interior; a `light` plate is white with the picture as its alpha. */
  kind: "base" | "light";
  /**
   * A plate of light is served as the file it is, not through the image
   * optimizer: the optimizer writes WebP, whose alpha channel is stored
   * without loss and came to four times the weight. `src` is AVIF, which
   * compresses alpha smoothly; `fallback` is a smaller WebP for a browser
   * without AVIF.
   */
  fallback?: { src: string; width: number; height: number };
  provenance: string;
}

const provenance = (plate: string) =>
  `Re-rendered on 2026-12-11 with Gamma image generation from the registered homepage hero photograph (legacy-bands.ts, data; S-158), at the product owner's instruction: ${plate}. Cropped to 16:9, neutral greyscale, 2400×1350 master. Decorative layer of the homepage scene; not operational photography.`;

export const HOME_SCENE = {
  far: {
    src: "/lsh/hero/scene/loft-far.jpg",
    description:
      "An empty industrial loft interior with steel roof trusses, pendant lamps and tall gridded windows.",
    width: 2400,
    height: 1350,
    kind: "base",
    provenance: provenance("the interior alone, with the figure and the displays removed"),
  },
  mid: {
    src: "/lsh/hero/scene/displays-mid.avif",
    fallback: { src: "/lsh/hero/scene/displays-mid-fallback.webp", width: 1280, height: 720 },
    description: "Translucent data displays, charts and a world map, as light on transparency.",
    width: 1920,
    height: 1080,
    kind: "light",
    provenance: provenance(
      "the data displays alone, with the one legible word in them softened, then stored at 1920×1080, with its black point lifted by about ten levels, as white with the picture as its alpha channel (AVIF, with a 1280×720 WebP fallback)",
    ),
  },
  near: {
    src: "/lsh/hero/scene/figure-near.avif",
    fallback: { src: "/lsh/hero/scene/figure-near-fallback.webp", width: 1280, height: 720 },
    description:
      "A woman in profile holding a plain cup, lit from the left, as light on transparency.",
    width: 1920,
    height: 1080,
    kind: "light",
    provenance: provenance(
      "the figure alone, everything outside her outline masked out, then stored at 1920×1080, with its black point lifted by about ten levels, as white with the picture as its alpha channel (AVIF, with a 1280×720 WebP fallback)",
    ),
  },
} as const satisfies Record<string, HomeSceneLayer>;

export type HomeSceneLayerKey = keyof typeof HOME_SCENE;

/** Back to front: the order the plates are painted in. */
export const HOME_SCENE_ORDER = [
  "far",
  "mid",
  "near",
] as const satisfies readonly HomeSceneLayerKey[];

/**
 * How each plate travels over the length of the page: its scale, its offset
 * (percent of the plate) and its opacity at five evenly spaced points of the
 * scroll. `pointer` is the most a fine pointer can add, in pixels. Depth is
 * the difference in rate, so at every point a nearer plate has grown more.
 *
 * The stylesheet carries the same figures as keyframes (`lsh-scene-far`,
 * `-mid`, `-near` in globals.css) for browsers that can drive an animation
 * from the scroll position themselves; home-scene.test.ts holds the two to
 * each other.
 */
export const HOME_SCENE_STOPS = [0, 0.25, 0.5, 0.75, 1] as const;

export interface HomeSceneCamera {
  scale: readonly number[];
  x: readonly number[];
  y: readonly number[];
  opacity: readonly number[];
  pointer: number;
}

export const HOME_SCENE_CAMERA = {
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
} as const satisfies Record<HomeSceneLayerKey, HomeSceneCamera>;

/** The keyframes a plate's camera amounts to, as the stylesheet writes them. */
export function sceneKeyframes(layer: HomeSceneLayerKey): string[] {
  const camera = HOME_SCENE_CAMERA[layer];
  return HOME_SCENE_STOPS.map(
    (stop, index) =>
      `${stop * 100}% { transform: translate3d(${camera.x[index]}%, ${camera.y[index]}%, 0) scale(${camera.scale[index]}); opacity: ${camera.opacity[index]}; }`,
  );
}
