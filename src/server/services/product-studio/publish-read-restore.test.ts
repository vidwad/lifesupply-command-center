/**
 * The last published description reads as none once a restore is newer
 * (2026-12-30), so no copy sends content a restore took off the listing.
 */
import { describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ logs: [] as { requestPayload: unknown }[] }));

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
});
