import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  HOME_SCENE,
  HOME_SCENE_CAMERA,
  HOME_SCENE_ORDER,
  HOME_SCENE_STOPS,
  sceneKeyframes,
  type HomeSceneLayer,
} from "./home-scene";

const ROOT = join(__dirname, "../../..");

function jpegSize(bytes: Buffer, rel: string) {
  let offset = 2;
  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) throw new Error(`bad marker at ${offset} in ${rel}`);
    const marker = bytes[offset + 1]!;
    const length = bytes.readUInt16BE(offset + 2);
    if (marker === 0xc0 || marker === 0xc2) {
      return { height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7) };
    }
    offset += 2 + length;
  }
  throw new Error(`no SOF marker in ${rel}`);
}

/** A WebP's canvas size and whether it carries alpha (extended or lossless form). */
function webpInfo(bytes: Buffer, rel: string) {
  if (bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WEBP")
    throw new Error(`not a WebP: ${rel}`);
  const chunk = bytes.toString("ascii", 12, 16);
  if (chunk === "VP8X")
    return {
      alpha: (bytes[20]! & 0x10) !== 0,
      width: bytes.readUIntLE(24, 3) + 1,
      height: bytes.readUIntLE(27, 3) + 1,
    };
  if (chunk === "VP8L" && bytes[20] === 0x2f) {
    // Signature byte, then 14 bits of width - 1, 14 of height - 1, 1 of alpha.
    const bits = bytes.readUInt32LE(21);
    return {
      alpha: ((bits >>> 28) & 1) === 1,
      width: (bits & 0x3fff) + 1,
      height: ((bits >>> 14) & 0x3fff) + 1,
    };
  }
  throw new Error(`unsupported WebP form (${chunk}) in ${rel}`);
}

/** An AVIF still: its first image-spatial-extents box gives the size. */
function avifSize(bytes: Buffer, rel: string) {
  if (bytes.toString("ascii", 4, 12) !== "ftypavif") throw new Error(`not an AVIF: ${rel}`);
  const at = bytes.indexOf("ispe", 0, "ascii");
  if (at === -1) throw new Error(`no ispe box in ${rel}`);
  return { width: bytes.readUInt32BE(at + 8), height: bytes.readUInt32BE(at + 12) };
}

describe("homepage scene layers", () => {
  const entries = Object.entries(HOME_SCENE) as [string, HomeSceneLayer][];

  it("ships three 16:9 plates at their registered size, within their weight", () => {
    expect(entries).toHaveLength(3);
    for (const [key, layer] of entries) {
      expect(layer.src, key).toMatch(/^\/lsh\/hero\/scene\/[a-z-]+\.(jpg|avif)$/);
      const rel = `public${layer.src}`;
      expect(existsSync(join(ROOT, rel)), key).toBe(true);
      const bytes = readFileSync(join(ROOT, rel));
      const size = layer.src.endsWith(".avif") ? avifSize(bytes, rel) : jpegSize(bytes, rel);
      expect(size, key).toEqual({ width: layer.width, height: layer.height });
      expect(layer.width / layer.height, key).toBeCloseTo(16 / 9, 2);
      // The interior is resized by the image optimizer; a plate of light is
      // served as the file it is, so its own weight is what a visitor pays.
      expect(bytes.length, key).toBeLessThan((layer.kind === "base" ? 450 : 110) * 1024);
    }
  });

  it("paints an opaque base first, then plates of light that carry their own alpha", () => {
    expect(HOME_SCENE_ORDER).toEqual(["far", "mid", "near"]);
    expect(HOME_SCENE.far.kind).toBe("base");
    expect(HOME_SCENE.far.src).toMatch(/\.jpg$/);
    expect("fallback" in HOME_SCENE.far).toBe(false);
    for (const key of ["mid", "near"] as const) {
      const layer = HOME_SCENE[key];
      expect(layer.kind, key).toBe("light");
      expect(layer.src, key).toMatch(/\.avif$/);
      // The fallback for a browser without AVIF: a WebP that does carry an
      // alpha channel. Without one the plate would paint the stage white.
      const rel = `public${layer.fallback.src}`;
      const info = webpInfo(readFileSync(join(ROOT, rel)), rel);
      expect(info.alpha, key).toBe(true);
      expect({ width: info.width, height: info.height }, key).toEqual({
        width: layer.fallback.width,
        height: layer.fallback.height,
      });
      expect(readFileSync(join(ROOT, rel)).length, key).toBeLessThan(200 * 1024);
    }
  });

  it("records that each plate derives from the registered hero and claims nothing", () => {
    for (const [key, layer] of entries) {
      expect(layer.provenance, key).toContain("registered homepage hero photograph");
      expect(layer.provenance, key).toContain("not operational photography");
      expect(layer.description, key).not.toMatch(
        /LifeSupply|Wellmart|Balkowitsch|employee|staff|customer|clinician|nurse|doctor/i,
      );
    }
  });

  it("grows nearer plates more at every point of the scroll", () => {
    const { far, mid, near } = HOME_SCENE_CAMERA;
    for (const camera of [far, mid, near]) {
      expect(camera.scale).toHaveLength(HOME_SCENE_STOPS.length);
      expect(camera.x).toHaveLength(HOME_SCENE_STOPS.length);
      expect(camera.y).toHaveLength(HOME_SCENE_STOPS.length);
      expect(camera.opacity).toHaveLength(HOME_SCENE_STOPS.length);
      // Every plate starts exactly in place, so the still scene and the
      // first frame of the moving one are the same picture.
      expect([camera.scale[0], camera.x[0], camera.y[0]]).toEqual([1, 0, 0]);
    }
    for (let index = 1; index < HOME_SCENE_STOPS.length; index += 1) {
      expect(mid.scale[index]!, `stop ${index}`).toBeGreaterThan(far.scale[index]!);
      expect(near.scale[index]!, `stop ${index}`).toBeGreaterThan(mid.scale[index]!);
    }
    expect(near.pointer).toBeGreaterThan(mid.pointer);
    expect(mid.pointer).toBeGreaterThan(far.pointer);
  });

  it("keeps the stylesheet's keyframes equal to the registered camera", () => {
    const css = readFileSync(join(ROOT, "src/styles/globals.css"), "utf8");
    const squash = (text: string) => text.replace(/\s+/g, " ").trim();
    for (const layer of HOME_SCENE_ORDER) {
      const start = css.indexOf(`@keyframes lsh-scene-${layer} {`);
      expect(start, layer).toBeGreaterThan(-1);
      const end = css.indexOf("@keyframes", start + 1);
      const block = squash(css.slice(start, end));
      expect(block, layer).toBe(
        squash(`@keyframes lsh-scene-${layer} { ${sceneKeyframes(layer).join(" ")} }`),
      );
    }
    // The scroll-driven rules apply only while the scene is moving and the
    // stylesheet is the driver; no blend mode is asked of the browser.
    expect(css).toContain("@supports (animation-timeline: view())");
    expect(css).toMatch(/\[data-scene-motion="on"\]\[data-scene-driver="css"\]/);
    const scene = css.slice(css.indexOf(".lsh-home-scene-grade"), css.indexOf(".lsh-scene-sheet"));
    expect(scene).not.toContain("mix-blend-mode");
  });
});
