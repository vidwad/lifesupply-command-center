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
  mainImageActor: null as string | null,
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
    auditLog: {
      findFirst: async ({ where }: { where: { entityType: string; action: { in: string[] } } }) =>
        where.entityType === "ProductStudioProject" &&
        where.action.in.includes("product_studio.main_image_set")
          ? { actorUserId: db.mainImageActor }
          : null,
    },
  },
}));

import {
  isSuperAdmin,
  mainImageChosenBy,
  mayChangeWorkOf,
  superAdminsAmong,
} from "./super-admin-work";

const SUPER = ["admin.manage_roles", "products.approve_bigcommerce_update"];
const ADMIN = ["products.update", "products.approve_bigcommerce_update"];

beforeEach(() => {
  db.superAdmins = new Set(["vid"]);
  db.lookups = 0;
  db.mainImageActor = null;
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

  it("the main-image chooser comes from the project's audit trail", async () => {
    db.mainImageActor = "vid";
    expect(await mainImageChosenBy("p")).toBe("vid");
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

  it.each([
    ["autopilot.ts", "export async function cancelProductStudioRun("],
    ["autopilot.ts", "export async function deleteProductStudioRun("],
    ["publish.ts", "export async function setAssetUploadMark("],
    ["publish.ts", "export async function setDescriptionUploadMark("],
    ["publish.ts", "export async function setMainImage("],
    ["publish.ts", "export async function restoreProductStudioListing("],
    ["index.ts", "export async function deleteProductStudioProject("],
    ["description.ts", "export async function updateProductStudioLongDescription("],
    ["description.ts", "export async function reformatProductStudioDescription("],
    ["twin-links.ts", "export async function unlinkTwinListing("],
    ["rerun.ts", "export async function startProjectAgain("],
  ])("%s %s", (file, start) => {
    const body = section(read(file), start);
    expect(body).toContain("actorPermissions: readonly string[];");
    expect(body).toMatch(/await mayChangeWorkOf\(args\.actorPermissions,/);
  });

  it("the bulk deletion passes the actor's permissions to each deletion", () => {
    const body = section(read("index.ts"), "export async function deleteProductStudioProjects(");
    expect(body).toContain("actorPermissions: args.actorPermissions,");
  });
});
