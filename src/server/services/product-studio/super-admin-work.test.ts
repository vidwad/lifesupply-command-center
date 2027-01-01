/**
 * "Admin should not be able to delete or change any Super Admin settings"
 * (owner decision, 2026-12-31).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  superAdmins: new Set<string>(["vid"]),
  lookups: 0,
  runs: [] as { createdById: string | null; createdAt: Date; completedAt: Date | null }[],
}));

vi.mock("@/server/db/client", () => ({
  prisma: {
    userRole: {
      findMany: async ({
        where,
      }: {
        where: {
          userId: { in: string[] };
          role: { rolePermissions: { some: { permission: { key: string } } } };
        };
      }) => {
        db.lookups += 1;
        const key = where.role.rolePermissions.some.permission.key;
        return key === "admin.manage_roles"
          ? where.userId.in.filter((id) => db.superAdmins.has(id)).map((userId) => ({ userId }))
          : [];
      },
    },
    productStudioRunItem: {
      findMany: async ({ where }: { where: { projectId: string } }) =>
        where.projectId === "p"
          ? db.runs
              .filter((run) => run.completedAt != null)
              .map((run) => ({
                startedAt: run.createdAt,
                completedAt: run.completedAt,
                run: { createdById: run.createdById },
              }))
          : [],
    },
  },
}));

import {
  isRunWork,
  isSuperAdmin,
  mainImageMark,
  mayChangeProjectWork,
  mayChangeWorkOf,
  superAdminsAmong,
} from "./super-admin-work";

const SUPER = ["admin.manage_roles", "products.approve_bigcommerce_update"];
const ADMIN = ["products.update", "products.approve_bigcommerce_update"];

beforeEach(() => {
  db.superAdmins = new Set(["vid"]);
  db.lookups = 0;
  db.runs = [];
});

describe("who may change whose work", () => {
  it("a Super Admin is whoever holds admin.manage_roles; the Admin role does not", () => {
    expect(isSuperAdmin(SUPER)).toBe(true);
    expect(isSuperAdmin(ADMIN)).toBe(false);
  });

  it("a Super Admin may change anyone's work, without a lookup", async () => {
    let called = false;
    expect(
      await mayChangeWorkOf(SUPER, async () => {
        called = true;
        return ["vid"];
      }),
    ).toBe(true);
    expect(called).toBe(false);
    expect(db.lookups).toBe(0);
  });

  it("an Admin may not change a Super Admin's work, and may change anyone else's", async () => {
    expect(await mayChangeWorkOf(ADMIN, ["vid"])).toBe(false);
    expect(await mayChangeWorkOf(ADMIN, ["deep", null, "vid"])).toBe(false);
    expect(await mayChangeWorkOf(ADMIN, ["deep", "sam"])).toBe(true);
    expect(await mayChangeWorkOf(ADMIN, [null, undefined])).toBe(true);
    expect(await mayChangeWorkOf(ADMIN, async () => ["vid"])).toBe(false);
  });

  it("asks once for everyone, and not at all when there is no one", async () => {
    expect([...(await superAdminsAmong(["vid", "vid", "deep"]))]).toEqual(["vid"]);
    expect(db.lookups).toBe(1);
    expect((await superAdminsAmong([null])).size).toBe(0);
    expect(db.lookups).toBe(1);
  });
});

describe("a run's work and a person's", () => {
  const FROM = new Date("2026-12-31T20:04:00Z");
  const TO = new Date("2026-12-31T20:10:00Z");
  const window = { createdById: "vid", from: FROM, to: TO };

  it("a mark is the run's when its creator set it while the run worked on the project", () => {
    expect(isRunWork({ userId: "vid", at: new Date("2026-12-31T20:08:00Z") }, [window])).toBe(true);
    expect(isRunWork({ userId: "vid", at: new Date("2026-12-31T21:00:00Z") }, [window])).toBe(
      false,
    );
    expect(isRunWork({ userId: "vid", at: new Date("2026-12-31T20:00:00Z") }, [window])).toBe(
      false,
    );
    expect(isRunWork({ userId: "deep", at: new Date("2026-12-31T20:08:00Z") }, [window])).toBe(
      false,
    );
    expect(isRunWork({ userId: null, at: FROM }, [window])).toBe(false);
    // A run still going counts until now.
    expect(
      isRunWork(
        { userId: "vid", at: new Date("2027-01-01T00:00:00Z") },
        [{ ...window, to: null }],
        new Date("2027-01-02T00:00:00Z"),
      ),
    ).toBe(true);
  });

  it("an Admin may clear a run's mark, not a Super Admin's made by hand", async () => {
    db.runs = [{ createdById: "vid", createdAt: FROM, completedAt: TO }];
    expect(
      await mayChangeProjectWork(ADMIN, "p", [
        { userId: "vid", at: new Date("2026-12-31T20:08:00Z") },
      ]),
    ).toBe(true);
    expect(
      await mayChangeProjectWork(ADMIN, "p", [
        { userId: "vid", at: new Date("2026-12-31T21:30:00Z") },
      ]),
    ).toBe(false);
    expect(await mayChangeProjectWork(ADMIN, "p", [])).toBe(true);
    expect(
      await mayChangeProjectWork(SUPER, "p", async () => [{ userId: "vid", at: new Date() }]),
    ).toBe(true);
  });

  it("a run that never finished with the product exempts nothing", async () => {
    db.runs = [{ createdById: "vid", createdAt: FROM, completedAt: null }];
    expect(
      await mayChangeProjectWork(ADMIN, "p", [
        { userId: "vid", at: new Date("2026-12-31T20:08:00Z") },
      ]),
    ).toBe(false);
  });

  it("the main-image choice is a mark only while an image is chosen", () => {
    const at = new Date();
    expect(
      mainImageMark({ mainImageAssetId: "a", mainImageChosenById: "vid", mainImageChosenAt: at }),
    ).toEqual([{ userId: "vid", at }]);
    expect(
      mainImageMark({ mainImageAssetId: null, mainImageChosenById: "vid", mainImageChosenAt: at }),
    ).toEqual([]);
  });
});

describe("run spans", () => {
  it("come from the run's work on this product, finished only", () => {
    const code = readFileSync(join(__dirname, "super-admin-work.ts"), "utf8");
    expect(code).toContain(
      "where: { projectId, startedAt: { not: null }, completedAt: { not: null } },",
    );
  });
});

describe("every action that changes or removes Studio work asks first", () => {
  const read = (file: string) => readFileSync(join(__dirname, file), "utf8");
  const section = (code: string, start: string) => {
    const at = code.indexOf(start);
    expect(at, start).toBeGreaterThan(-1);
    const next = code.indexOf("\nexport async function ", at + start.length);
    return code.slice(at, next === -1 ? undefined : next);
  };

  // Each service, and what it must ask about: not merely that it asks.
  it.each([
    ["autopilot.ts", "export async function cancelProductStudioRun(", "[run.createdById]"],
    ["autopilot.ts", "export async function deleteProductStudioRun(", "[run.createdById]"],
    [
      "publish.ts",
      "export async function setAssetUploadMark(",
      "{ userId: asset.uploadApprovedById, at: asset.uploadApprovedAt }",
    ],
    [
      "publish.ts",
      "export async function setDescriptionUploadMark(",
      "userId: project.descriptionUploadApprovedById",
    ],
    ["publish.ts", "export async function setMainImage(", "mainImageMark(project)"],
    [
      "publish.ts",
      "export async function restoreProductStudioListing(",
      ".filter((log) => !isRestorePayload(log.requestPayload))",
    ],
    ["index.ts", "export async function deleteProductStudioProject(", "[project.createdById]"],
    [
      "index.ts",
      "export async function reviewProductStudioAsset(",
      "draftChoiceMarks(asset, asset.project)",
    ],
    [
      "index.ts",
      "export async function queueProductStudioGeneration(",
      "draftChoiceMarks(latest, latest.project)",
    ],
    [
      "index.ts",
      "export async function queueProductStudioResearch(",
      "userId: project.descriptionUploadApprovedById",
    ],
    [
      "description.ts",
      "export async function updateProductStudioLongDescription(",
      "userId: project.descriptionUploadApprovedById",
    ],
    [
      "description.ts",
      "export async function reformatProductStudioDescription(",
      "userId: project.descriptionUploadApprovedById",
    ],
    [
      "twin-links.ts",
      "export async function unlinkTwinListing(",
      "[link.linkedById, link.approvedById]",
    ],
    ["rerun.ts", "export async function startProjectAgain(", "...mainImageMark(before),"],
  ])("%s %s", (file, start, asksAbout) => {
    const body = section(read(file), start);
    expect(body).toMatch(/actorPermissions\??: readonly string\[\];/);
    expect(body).toMatch(/await mayChange(WorkOf|ProjectWork)\(\s*args\.actorPermissions/);
    expect(body).toContain(asksAbout);
  });

  it("the bulk deletion passes the actor's permissions to each deletion", () => {
    const body = section(read("index.ts"), "export async function deleteProductStudioProjects(");
    expect(body).toContain("actorPermissions: args.actorPermissions,");
  });
});

describe("the smaller rules from the review (2026-12-31)", () => {
  const read = (file: string) => readFileSync(join(__dirname, file), "utf8");

  it("research clears the description's mark when it rewrites the text", () => {
    const jobs = read("jobs.ts");
    const at = jobs.indexOf("longDescription: listing.longDescription,");
    expect(at).toBeGreaterThan(0);
    const after = jobs.slice(at, at + 300);
    expect(after).toContain("descriptionUploadApprovedAt: null,");
    expect(after).toContain("descriptionUploadApprovedById: null,");
  });

  it("clearing the main image clears who chose it, and a choice records its chooser", () => {
    const publish = read("publish.ts");
    expect(publish).toContain("mainImageChosenById: args.assetId ? args.actorUserId : null,");
    expect(publish).toContain("mainImageChosenAt: args.assetId ? new Date() : null,");
  });

  it("marks and the main image are written only if still as read", () => {
    const publish = read("publish.ts");
    expect(publish).toContain("uploadApprovedById: asset.uploadApprovedById,");
    expect(publish).toContain(
      "descriptionUploadApprovedById: project.descriptionUploadApprovedById,",
    );
    expect(publish).toContain("mainImageChosenById: project.mainImageChosenById,");
    const description = read("description.ts");
    expect(
      description.match(/descriptionUploadApprovedById: project\.descriptionUploadApprovedById,/g),
    ).toHaveLength(2);
  });

  it("a run's main-image refusal is skipped, not a failure", () => {
    const runPublish = read("autopilot-publish.ts");
    const at = runPublish.indexOf("await setMainImage({");
    const around = runPublish.slice(at - 200, at + 300);
    expect(around).toContain("try {");
    expect(around).toContain("if (!(error instanceof ProductStudioInputError)) throw error;");
  });
});
