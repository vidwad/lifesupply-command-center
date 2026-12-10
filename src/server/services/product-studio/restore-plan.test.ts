/**
 * The listing-restore plan (DAT-01n): what it undoes, what it leaves alone,
 * and when it refuses.
 */
import { describe, expect, it } from "vitest";

import { planListingRestore, type RestoreSource } from "./restore-plan";

const original = {
  name: "AMG 570-584 Splinter Forceps, Fine, 4in, Stainless, Sterile",
  description: "<p>AMG 570-584 SPLINTER FORCEPS</p>",
  images: [{ id: 80814, isThumbnail: true, sortOrder: 0 }],
};
const source: RestoreSource = {
  original,
  uploadedImageIds: [140153, 140154, 140155, 140156],
  publishedDescriptionHtml: "<p>JOBST Opaque Thigh High</p>",
};
const liveAfterPublish = {
  name: original.name,
  description: "<p>JOBST Opaque Thigh High</p>",
  images: [
    { id: 140153, isThumbnail: true, sortOrder: 0 },
    { id: 80814, isThumbnail: false, sortOrder: 1 },
    { id: 140154, isThumbnail: false, sortOrder: 2 },
    { id: 140155, isThumbnail: false, sortOrder: 3 },
    { id: 140156, isThumbnail: false, sortOrder: 4 },
  ],
};

describe("planListingRestore", () => {
  it("restores the thumbnail, removes the uploaded images and puts the description back", () => {
    const plan = planListingRestore(source, liveAfterPublish);
    expect(plan).toEqual({
      ok: true,
      thumbnail: { imageId: 80814, sortOrder: 0 },
      liveThumbnailImageId: 140153,
      deleteImageIds: [140153, 140154, 140155, 140156],
      description: { html: original.description },
      notes: [],
    });
  });

  it("never removes an image it did not upload", () => {
    const live = {
      ...liveAfterPublish,
      images: [...liveAfterPublish.images, { id: 99999, isThumbnail: false, sortOrder: 9 }],
    };
    const plan = planListingRestore(source, live);
    expect(plan.ok && plan.deleteImageIds).not.toContain(99999);
    expect(plan.ok && plan.deleteImageIds).not.toContain(80814);
  });

  it("leaves a description someone edited after the publish, and says so", () => {
    const plan = planListingRestore(source, {
      ...liveAfterPublish,
      description: "<p>Hand edit</p>",
    });
    expect(plan.ok && plan.description).toBeNull();
    expect(plan.ok && plan.notes.join(" ")).toMatch(/changed on the store after the publish/);
  });

  it("treats whitespace differences as the same description", () => {
    const plan = planListingRestore(source, {
      ...liveAfterPublish,
      description: "  <p>JOBST   Opaque Thigh High</p>\n",
    });
    expect(plan.ok && plan.description).toEqual({ html: original.description });
  });

  it("notes images already gone and an original thumbnail that no longer exists", () => {
    const live = {
      ...liveAfterPublish,
      images: [{ id: 140154, isThumbnail: true, sortOrder: 0 }],
    };
    const plan = planListingRestore(source, live);
    expect(plan.ok && plan.deleteImageIds).toEqual([140154]);
    expect(plan.ok && plan.thumbnail).toBeNull();
    expect(plan.ok && plan.notes.join(" ")).toMatch(
      /Already removed.*140153.*original thumbnail, image 80814, is no longer/,
    );
  });

  it("does not move a thumbnail that is already the original", () => {
    const live = {
      ...liveAfterPublish,
      images: liveAfterPublish.images.map((image) => ({
        ...image,
        isThumbnail: image.id === 80814,
      })),
    };
    const plan = planListingRestore(source, live);
    expect(plan.ok && plan.thumbnail).toBeNull();
  });

  it("refuses a listing whose name is not the one recorded before the publish", () => {
    const plan = planListingRestore(source, {
      ...liveAfterPublish,
      name: "JOBST Opaque Thigh High",
    });
    expect(plan).toMatchObject({ ok: false, reason: "listing_identity_mismatch" });
  });

  it("refuses a project that published nothing", () => {
    const plan = planListingRestore(
      { original, uploadedImageIds: [], publishedDescriptionHtml: null },
      liveAfterPublish,
    );
    expect(plan).toMatchObject({ ok: false, reason: "nothing_published" });
  });

  it("leaves a thumbnail someone chose by hand after the publish", () => {
    const live = {
      ...liveAfterPublish,
      images: [
        ...liveAfterPublish.images.map((image) => ({ ...image, isThumbnail: false })),
        { id: 77777, isThumbnail: true, sortOrder: 0 },
      ],
    };
    const plan = planListingRestore(source, live);
    expect(plan.ok && plan.thumbnail).toBeNull();
    expect(plan.ok && plan.notes.join(" ")).toMatch(/changed by hand to image 77777/);
  });

  it("leaves an empty original description for a hand fix, since the store refuses empty", () => {
    const plan = planListingRestore(
      { ...source, original: { ...original, description: "  " } },
      liveAfterPublish,
    );
    expect(plan.ok && plan.description).toBeNull();
    expect(plan.ok && plan.notes.join(" ")).toMatch(/will not accept an empty one/);
  });

  it("never deletes an image the listing had before the publish, even if a log claims it", () => {
    const plan = planListingRestore(
      { ...source, uploadedImageIds: [...source.uploadedImageIds, 80814] },
      liveAfterPublish,
    );
    expect(plan.ok && plan.deleteImageIds).not.toContain(80814);
    expect(plan.ok && plan.notes.join(" ")).toMatch(/already had; that image is kept/);
  });

  it("refuses when the SKU differs even if the name matches", () => {
    const plan = planListingRestore(
      { ...source, original: { ...original, sku: "AMG-570-584" } },
      { ...liveAfterPublish, sku: "JOBST-1" },
    );
    expect(plan).toMatchObject({ ok: false, reason: "listing_identity_mismatch" });
  });
});
