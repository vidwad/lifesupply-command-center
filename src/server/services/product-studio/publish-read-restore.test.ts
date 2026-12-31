/**
 * The last published description reads as none once a restore is newer
 * (2026-12-30), so no copy sends content a restore took off the listing.
 */
import { describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  logs: [] as { requestPayload: unknown; writtenAt?: Date | null }[],
}));

vi.mock("@/server/db/client", () => ({
  prisma: { productStudioPublishLog: { findMany: async () => db.logs } },
}));
vi.mock("@/server/services/feature-flags", () => ({ isFeatureOn: vi.fn() }));

import { lastPublishedDescriptionHtml } from "./publish-read";

const publish = (html: string) => ({ requestPayload: { body: { description: html } } });
const restore = { requestPayload: { restore: true, body: { description: "<p>store's own</p>" } } };

describe("lastPublishedDescriptionHtml", () => {
  it("is the newest publish's description", async () => {
    db.logs = [publish("<p>new</p>"), publish("<p>old</p>")];
    expect(await lastPublishedDescriptionHtml("p", "ls")).toBe("<p>new</p>");
  });

  it("is none when a restore is newer than the last publish", async () => {
    db.logs = [restore, publish("<p>studio</p>")];
    expect(await lastPublishedDescriptionHtml("p", "ls")).toBeNull();
  });

  it("a publish after a restore counts again", async () => {
    db.logs = [publish("<p>again</p>"), restore, publish("<p>studio</p>")];
    expect(await lastPublishedDescriptionHtml("p", "ls")).toBe("<p>again</p>");
  });

  it("for a copy, none when the last publish is older than the project's restart (2026-12-31)", async () => {
    const restart = new Date("2026-12-31T21:00:00Z");
    db.logs = [{ ...publish("<p>wrong photo</p>"), writtenAt: new Date("2026-12-31T20:08:39Z") }];
    expect(await lastPublishedDescriptionHtml("p", "ls", restart)).toBeNull();
    db.logs = [
      { ...publish("<p>right photo</p>"), writtenAt: new Date("2027-01-02T10:00:00Z") },
      { ...publish("<p>wrong photo</p>"), writtenAt: new Date("2026-12-31T20:08:39Z") },
    ];
    expect(await lastPublishedDescriptionHtml("p", "ls", restart)).toBe("<p>right photo</p>");
    // Without a restart, as before.
    db.logs = [{ ...publish("<p>wrong photo</p>"), writtenAt: new Date("2026-12-31T20:08:39Z") }];
    expect(await lastPublishedDescriptionHtml("p", "ls")).toBe("<p>wrong photo</p>");
  });
});
