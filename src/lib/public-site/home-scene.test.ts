import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { HOME_SCENE, HOME_SCENE_ORDER, type HomeSceneLayer } from "./home-scene";

const ROOT = join(__dirname, "../../..");

function jpegSize(rel: string) {
  const bytes = readFileSync(join(ROOT, rel));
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

describe("homepage scene layers", () => {
  const entries = Object.entries(HOME_SCENE) as [string, HomeSceneLayer][];

  it("ships three 16:9 plates at their registered size, each under 450 KB", () => {
    expect(entries).toHaveLength(3);
    for (const [key, layer] of entries) {
      expect(layer.src, key).toMatch(/^\/lsh\/hero\/scene\/[a-z-]+\.jpg$/);
      const rel = `public${layer.src}`;
      expect(existsSync(join(ROOT, rel)), key).toBe(true);
      expect(jpegSize(rel), key).toEqual({ width: layer.width, height: layer.height });
      expect(layer.width / layer.height, key).toBeCloseTo(16 / 9, 2);
      expect(readFileSync(join(ROOT, rel)).length, key).toBeLessThan(450 * 1024);
    }
  });

  it("paints an opaque base first and screen-blended plates over it", () => {
    expect(HOME_SCENE_ORDER).toEqual(["far", "mid", "near"]);
    expect(HOME_SCENE.far.blend).toBe("normal");
    expect(HOME_SCENE.mid.blend).toBe("screen");
    expect(HOME_SCENE.near.blend).toBe("screen");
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
});
