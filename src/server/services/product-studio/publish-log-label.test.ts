import { describe, expect, it } from "vitest";

import { publishLogLabel } from "./publish-log-label";

describe("publishLogLabel", () => {
  const base = {
    kind: "image",
    restoreStep: null,
    bigCommerceImageId: 140153,
    asset: { compositionSlot: 2, revision: 1 },
  };

  it("labels a publish as before", () => {
    expect(publishLogLabel(base)).toBe("Composition 2 → image #140153");
    expect(publishLogLabel({ ...base, kind: "description", bigCommerceImageId: null })).toBe(
      "Full description",
    );
  });

  it("labels restore steps as restores", () => {
    expect(
      publishLogLabel({
        ...base,
        restoreStep: "thumbnail",
        bigCommerceImageId: 80814,
        asset: null,
      }),
    ).toBe("Restore: original thumbnail image #80814");
    expect(publishLogLabel({ ...base, restoreStep: "delete_image", asset: null })).toBe(
      "Restore: removed Studio image #140153",
    );
    expect(
      publishLogLabel({ ...base, kind: "description", restoreStep: "description", asset: null }),
    ).toBe("Restore: original description");
  });
});
