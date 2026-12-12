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
 * displays alone on black, and the figure alone on black. The two upper
 * plates are drawn with a screen blend, so their black is transparent and the
 * double exposure of the original is kept.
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
  /** `normal` is the opaque base; `screen` plates treat black as transparent. */
  blend: "normal" | "screen";
  provenance: string;
}

const provenance = (plate: string) =>
  `Re-rendered on 2026-12-11 with Gamma image generation from the registered homepage hero photograph (legacy-bands.ts, data; S-158), at the product owner's instruction: ${plate}. Cropped to 16:9, neutral greyscale, 2400×1350. Decorative layer of the homepage scene; not operational photography.`;

export const HOME_SCENE = {
  far: {
    src: "/lsh/hero/scene/loft-far.jpg",
    description:
      "An empty industrial loft interior with steel roof trusses, pendant lamps and tall gridded windows.",
    width: 2400,
    height: 1350,
    blend: "normal",
    provenance: provenance("the interior alone, with the figure and the displays removed"),
  },
  mid: {
    src: "/lsh/hero/scene/displays-mid.jpg",
    description: "Translucent data displays, charts and a world map, glowing on black.",
    width: 2400,
    height: 1350,
    blend: "screen",
    provenance: provenance(
      "the data displays alone on black, with the one legible word in them softened",
    ),
  },
  near: {
    src: "/lsh/hero/scene/figure-near.jpg",
    description: "A woman in profile holding a plain cup, lit from the left, on black.",
    width: 2400,
    height: 1350,
    blend: "screen",
    provenance: provenance(
      "the figure alone on black, everything outside her outline masked to black",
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
