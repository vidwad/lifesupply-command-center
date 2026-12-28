/**
 * Clinic supply lists and reorder drafts (CLN-02). The acceptance examples
 * are WP-01 to WP-08 in docs/90-day-program/work-packages/CLN-01.md; WP-05
 * (linking a placed order) and WP-07 (delivery discrepancies) belong to the
 * next slice and are not built.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { PERMISSIONS } from "@/lib/permissions";

import { createTestDb, type TestDb } from "./test-db";

const state = vi.hoisted(() => ({ db: null as unknown as TestDb, audits: [] as unknown[] }));

vi.mock("@/server/db/client", () => ({
  prisma: new Proxy(
    {},
    { get: (_target, name: string) => (state.db.prisma as Record<string, unknown>)[name] },
  ),
}));
vi.mock("@/server/audit", () => ({
  writeAudit: vi.fn(async (entry: unknown) => {
    state.audits.push(entry);
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import {
  approvalVisibleTo,
  approvalsVisibleWhere,
  approve,
  canUserApprove,
  getApprovalCounts,
  listApprovals,
  reject,
  withdraw,
} from "../approvals";
import {
  accountScope,
  buildClinicActor,
  canEditSite,
  canSeeSite,
  canSubmitFor,
  type ClinicActor,
} from "./access";
import {
  cancelDraft,
  createDraftFromList,
  getReorderDraft,
  removeDraftLine,
  setDraftNotes,
  submitDraft,
  updateDraftLine,
} from "./drafts";
import {
  CLINIC_APPROVAL_TYPE,
  ClinicAccessError,
  ClinicValidationError,
  MAX_QUANTITY,
  NOTES_EXCLUSION_LABEL,
  TYPED_TEXT_EXCLUSION_LABEL,
  cleanName,
  cleanNotes,
  draftTotal,
  parseCabinetCount,
  parseQuantity,
  priceSourceLabel,
  submitProblems,
} from "./rules";
import {
  addSupplyListLine,
  createSupplyList,
  getClinicAccount,
  getSupplyList,
  listClinicAccounts,
  removeSupplyListLine,
  searchListableVariants,
  updateSupplyListLine,
} from "./supply-lists";

const DOOR = PERMISSIONS.CLINIC_ACCESS;
const STAFF = [DOOR, PERMISSIONS.CLINIC_VIEW];
const MANAGER = [...STAFF, PERMISSIONS.CLINIC_MANAGE_ACCOUNTS];
const REVIEWER = [...STAFF, PERMISSIONS.CLINIC_APPROVE_DRAFTS];

type World = ReturnType<typeof buildWorld>;

/** Two clinic accounts on one store, a second store, and the people around them. */
function buildWorld() {
  const db = createTestDb();
  state.db = db;
  state.audits = [];
  const store = db.add("store", { name: "LifeSupply.ca" });
  const otherStore = db.add("store", { name: "WellmartMedical.com" });

  const product = (storeId: string, name: string, sku: string, price: number, summary?: string) => {
    const p = db.add("product", { storeId, name, deletedAt: null as Date | null });
    const v = db.add("productVariant", {
      productId: p.id,
      sku,
      price,
      optionSummary: summary ?? null,
    });
    return { product: p, variant: v };
  };
  const gloves = product(store.id, "Nitrile gloves", "GLV-100", 12.5, "Box of 100, medium");
  const gauze = product(store.id, "Gauze pads", "GAU-200", 4.25);
  const tape = product(store.id, "Paper tape", "TAP-300", 2);
  const foreign = product(otherStore.id, "Nitrile gloves", "GLV-100", 19);

  const user = (name: string) => db.add("user", { name });
  const users = {
    adminA: user("Avery Admin"),
    buyerA: user("Blake Buyer"),
    adminB: user("Casey Admin"),
    viewer: user("Val Viewer"),
    manager: user("Morgan Manager"),
    reviewer: user("Riley Reviewer"),
  };

  const account = (name: string) => {
    const a = db.add("clinicAccount", {
      name,
      storeId: store.id,
      status: "active",
      isSynthetic: true,
      termsReference: null,
    });
    const main = db.add("clinicSite", {
      clinicAccountId: a.id,
      name: `${name} main`,
      active: true,
    });
    const second = db.add("clinicSite", {
      clinicAccountId: a.id,
      name: `${name} second`,
      active: true,
    });
    return { account: a, main, second };
  };
  const a = account("Alpha Clinic");
  const b = account("Beta Clinic");

  const member = (accountId: string, userId: string, role: "buyer" | "admin", siteIds: string[]) =>
    db.add("clinicAccountMember", { clinicAccountId: accountId, userId, role, siteIds });
  member(a.account.id, users.adminA.id, "admin", []);
  member(a.account.id, users.buyerA.id, "buyer", [a.main.id]);
  member(b.account.id, users.adminB.id, "admin", []);

  const actorFor = (userId: string, permissions: string[]): ClinicActor =>
    buildClinicActor(
      { id: userId, permissions },
      db
        .rows("clinicAccountMember")
        .filter((m) => m.userId === userId)
        .map((m) => ({
          clinicAccountId: m.clinicAccountId as string,
          role: m.role as "buyer" | "admin",
          siteIds: m.siteIds as string[],
        })),
    );

  return {
    db,
    store,
    otherStore,
    gloves,
    gauze,
    tape,
    foreign,
    users,
    a,
    b,
    actors: {
      adminA: actorFor(users.adminA.id, [DOOR]),
      buyerA: actorFor(users.buyerA.id, [DOOR]),
      adminB: actorFor(users.adminB.id, [DOOR]),
      viewer: actorFor(users.viewer.id, STAFF),
      manager: actorFor(users.manager.id, MANAGER),
      reviewer: actorFor(users.reviewer.id, REVIEWER),
    },
  };
}

/** A list at Alpha's main site holding gloves (2) and gauze (5). */
async function listWithLines(world: World): Promise<string> {
  const list = await createSupplyList(world.actors.buyerA, {
    accountId: world.a.account.id,
    siteId: world.a.main.id,
    name: "Monthly consumables",
  });
  await addSupplyListLine(world.actors.buyerA, {
    listId: list.id,
    variantId: world.gloves.variant.id,
    defaultQty: "2",
  });
  await addSupplyListLine(world.actors.buyerA, {
    listId: list.id,
    variantId: world.gauze.variant.id,
    defaultQty: "5",
  });
  return list.id;
}

async function submittedDraft(world: World): Promise<{ draftId: string; approvalId: string }> {
  const listId = await listWithLines(world);
  const draft = await createDraftFromList(world.actors.buyerA, { listId, kind: "order" });
  const { approvalId } = await submitDraft(world.actors.adminA, { draftId: draft.id });
  return { draftId: draft.id, approvalId };
}

let world: World;
beforeEach(() => {
  world = buildWorld();
});

// -----------------------------------------------------------------------------

describe("rules", () => {
  it("takes a quantity only as a whole number from 1 to the limit", () => {
    expect(parseQuantity("3")).toBe(3);
    expect(parseQuantity(" 12 ")).toBe(12);
    expect(parseQuantity(String(MAX_QUANTITY))).toBe(MAX_QUANTITY);
    for (const bad of ["0", "-1", "1.5", "1e3", "", "abc", String(MAX_QUANTITY + 1), null]) {
      expect(parseQuantity(bad)).toBeNull();
    }
  });

  it("takes a shelf count as blank, or a whole number including zero", () => {
    expect(parseCabinetCount("")).toBeNull();
    expect(parseCabinetCount(undefined)).toBeNull();
    expect(parseCabinetCount("0")).toBe(0);
    expect(parseCabinetCount("40")).toBe(40);
    expect(parseCabinetCount("-2")).toBeUndefined();
    expect(parseCabinetCount("2.5")).toBeUndefined();
    expect(parseCabinetCount("100000")).toBeUndefined();
  });

  it("cleans names and notes within their limits", () => {
    expect(cleanName("  Monthly   list ")).toBe("Monthly list");
    expect(cleanName("   ")).toBeNull();
    expect(cleanName("x".repeat(81))).toBeNull();
    expect(cleanNotes("  ")).toBeNull();
    expect(cleanNotes(" leave at the back door ")).toBe("leave at the back door");
    expect(cleanNotes("x".repeat(501))).toBeUndefined();
  });

  it("totals in cents, so three at 0.1 is 0.3", () => {
    expect(draftTotal([{ requestedQty: 3, unitPrice: 0.1 }])).toBe(0.3);
    expect(
      draftTotal([
        { requestedQty: 2, unitPrice: 12.5 },
        { requestedQty: 5, unitPrice: 4.25 },
      ]),
    ).toBe(46.25);
  });

  it("names each line that stops a submission (WP-02)", () => {
    expect(submitProblems([])).toEqual(["This draft has no lines."]);
    const problems = submitProblems([
      { sku: "A-1", productName: "Fine", requestedQty: 1, available: true },
      { sku: "B-2", productName: "Gone", requestedQty: 1, available: false },
      { sku: "C-3", productName: "Zero", requestedQty: 0, available: true },
    ]);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain("B-2 (Gone) is no longer in the catalogue");
    expect(problems[1]).toContain("C-3 (Zero) needs a quantity");
  });

  it("labels a price that is not a verified account price (WP-02)", () => {
    expect(priceSourceLabel("list_unverified")).toBe("List price, account price not verified");
    expect(priceSourceLabel("term")).toBe("Account price");
    // An unknown source is never shown as verified.
    expect(priceSourceLabel("anything")).toBe("List price, account price not verified");
  });
});

describe("who sees and changes what (WP-03)", () => {
  it("refuses a user without the module's door", () => {
    expect(() => buildClinicActor({ id: "u", permissions: [PERMISSIONS.CLINIC_VIEW] }, [])).toThrow(
      ClinicAccessError,
    );
  });

  it("scopes a member to their own account and a buyer to their own sites", () => {
    const { actors, a, b } = world;
    expect(accountScope(actors.adminA)).toEqual({ id: { in: [a.account.id] } });
    expect(accountScope(actors.viewer)).toEqual({});
    expect(canSeeSite(actors.buyerA, a.account.id, a.main.id)).toBe(true);
    expect(canSeeSite(actors.buyerA, a.account.id, a.second.id)).toBe(false);
    expect(canSeeSite(actors.adminA, a.account.id, a.second.id)).toBe(true);
    expect(canSeeSite(actors.adminA, b.account.id, b.main.id)).toBe(false);
    expect(canEditSite(actors.adminA, b.account.id, b.main.id)).toBe(false);
  });

  it("lets staff see every account but change one only with the manage permission", () => {
    const { actors, a } = world;
    expect(canSeeSite(actors.viewer, a.account.id, a.main.id)).toBe(true);
    expect(canEditSite(actors.viewer, a.account.id, a.main.id)).toBe(false);
    expect(canEditSite(actors.manager, a.account.id, a.main.id)).toBe(true);
    // A reviewer reviews; reviewing is not permission to edit on a clinic's behalf.
    expect(canEditSite(actors.reviewer, a.account.id, a.main.id)).toBe(false);
  });

  it("has the account admin submit, not the buyer (D-6 default)", () => {
    const { actors, a } = world;
    expect(canSubmitFor(actors.adminA, a.account.id, a.main.id)).toBe(true);
    expect(canSubmitFor(actors.buyerA, a.account.id, a.main.id)).toBe(false);
    expect(canSubmitFor(actors.manager, a.account.id, a.main.id)).toBe(true);
    expect(canSubmitFor(actors.viewer, a.account.id, a.main.id)).toBe(false);
  });

  it("lists only the accounts the actor may see", async () => {
    const names = async (actor: ClinicActor) =>
      (await listClinicAccounts(actor)).map((row) => row.name);
    expect(await names(world.actors.adminA)).toEqual(["Alpha Clinic"]);
    expect(await names(world.actors.adminB)).toEqual(["Beta Clinic"]);
    expect(await names(world.actors.viewer)).toEqual(["Alpha Clinic", "Beta Clinic"]);
  });

  it("answers another account's records as if they did not exist", async () => {
    const { actors, a } = world;
    const listId = await listWithLines(world);
    const draft = await createDraftFromList(actors.buyerA, { listId, kind: "order" });
    const lineId = world.db.rows("reorderDraftLine")[0]!.id as string;
    const listLineId = world.db.rows("supplyListLine")[0]!.id as string;

    await expect(getClinicAccount(actors.adminB, a.account.id)).rejects.toThrow(ClinicAccessError);
    await expect(getSupplyList(actors.adminB, listId)).rejects.toThrow(ClinicAccessError);
    await expect(searchListableVariants(actors.adminB, listId, "glove")).rejects.toThrow(
      ClinicAccessError,
    );
    await expect(
      addSupplyListLine(actors.adminB, {
        listId,
        variantId: world.tape.variant.id,
        defaultQty: "1",
      }),
    ).rejects.toThrow(ClinicAccessError);
    await expect(
      updateSupplyListLine(actors.adminB, { lineId: listLineId, defaultQty: "9" }),
    ).rejects.toThrow(ClinicAccessError);
    await expect(removeSupplyListLine(actors.adminB, { lineId: listLineId })).rejects.toThrow(
      ClinicAccessError,
    );
    await expect(createDraftFromList(actors.adminB, { listId, kind: "order" })).rejects.toThrow(
      ClinicAccessError,
    );
    await expect(getReorderDraft(actors.adminB, draft.id)).rejects.toThrow(ClinicAccessError);
    await expect(
      updateDraftLine(actors.adminB, { lineId, requestedQty: "9", cabinetCount: "" }),
    ).rejects.toThrow(ClinicAccessError);
    await expect(removeDraftLine(actors.adminB, { lineId })).rejects.toThrow(ClinicAccessError);
    await expect(setDraftNotes(actors.adminB, { draftId: draft.id, notes: "x" })).rejects.toThrow(
      ClinicAccessError,
    );
    await expect(submitDraft(actors.adminB, { draftId: draft.id })).rejects.toThrow(
      ClinicAccessError,
    );
    await expect(cancelDraft(actors.adminB, { draftId: draft.id })).rejects.toThrow(
      ClinicAccessError,
    );
    // Nothing moved.
    expect(world.db.rows("supplyListLine")).toHaveLength(2);
    expect(world.db.rows("reorderDraft")[0]!.status).toBe("draft");
  });

  it("refuses a list for a site of another account, even with an account the actor owns", async () => {
    await expect(
      createSupplyList(world.actors.adminA, {
        accountId: world.a.account.id,
        siteId: world.b.main.id,
        name: "Borrowed site",
      }),
    ).rejects.toThrow(ClinicAccessError);
    expect(world.db.rows("supplyList")).toHaveLength(0);
  });

  it("keeps a buyer out of a site they are not assigned to", async () => {
    const { actors, a } = world;
    const list = await createSupplyList(actors.adminA, {
      accountId: a.account.id,
      siteId: a.second.id,
      name: "Second site list",
    });
    await expect(getSupplyList(actors.buyerA, list.id)).rejects.toThrow(ClinicAccessError);
    await expect(
      createSupplyList(actors.buyerA, { accountId: a.account.id, siteId: a.second.id, name: "x" }),
    ).rejects.toThrow(ClinicAccessError);
    const seen = await getClinicAccount(actors.buyerA, a.account.id);
    expect(seen.sites.map((site) => site.name)).toEqual(["Alpha Clinic main"]);
    expect(seen.supplyLists).toEqual([]);
    // A buyer is not shown who else works for the account.
    expect(seen.members).toBeNull();
    expect((await getClinicAccount(actors.adminA, a.account.id)).members).toEqual([
      { name: "Avery Admin", role: "admin" },
      { name: "Blake Buyer", role: "buyer" },
    ]);
  });

  it("lets staff read a list they cannot change", async () => {
    const listId = await listWithLines(world);
    const list = await getSupplyList(world.actors.viewer, listId);
    expect(list.canEdit).toBe(false);
    await expect(
      addSupplyListLine(world.actors.viewer, {
        listId,
        variantId: world.tape.variant.id,
        defaultQty: "1",
      }),
    ).rejects.toThrow(ClinicAccessError);
  });
});

describe("supply lists", () => {
  it("adds a line from the account's own catalogue, with the store's pack wording", async () => {
    const listId = await listWithLines(world);
    const list = await getSupplyList(world.actors.buyerA, listId);
    expect(list.lines).toEqual([
      expect.objectContaining({
        productName: "Gauze pads",
        sku: "GAU-200",
        packDescription: null,
        defaultQty: 5,
        listPrice: 4.25,
        available: true,
      }),
      expect.objectContaining({
        productName: "Nitrile gloves",
        sku: "GLV-100",
        packDescription: "Box of 100, medium",
        defaultQty: 2,
        listPrice: 12.5,
        available: true,
      }),
    ]);
  });

  it("refuses another store's listing, a retired listing, a duplicate and a bad quantity", async () => {
    const listId = await listWithLines(world);
    const add = (variantId: string, defaultQty: string) =>
      addSupplyListLine(world.actors.buyerA, { listId, variantId, defaultQty });
    await expect(add(world.foreign.variant.id, "1")).rejects.toThrow(
      "not in this account's store catalogue",
    );
    world.tape.product.deletedAt = new Date();
    await expect(add(world.tape.variant.id, "1")).rejects.toThrow(ClinicValidationError);
    await expect(add(world.gloves.variant.id, "1")).rejects.toThrow("already on this list");
    world.tape.product.deletedAt = null;
    await expect(add(world.tape.variant.id, "0")).rejects.toThrow("whole quantity");
    expect(world.db.rows("supplyListLine")).toHaveLength(2);
  });

  it("searches only the account's own store and marks what is already listed", async () => {
    const listId = await listWithLines(world);
    const results = await searchListableVariants(world.actors.buyerA, listId, "glv");
    expect(results).toEqual([
      expect.objectContaining({ variantId: world.gloves.variant.id, onList: true }),
    ]);
    expect(await searchListableVariants(world.actors.buyerA, listId, "tape")).toEqual([
      expect.objectContaining({ sku: "TAP-300", onList: false, listPrice: 2 }),
    ]);
    // Too short to search.
    expect(await searchListableVariants(world.actors.buyerA, listId, "gl")).toEqual([]);
  });

  it("changes and removes a line, and records each in the audit log", async () => {
    const listId = await listWithLines(world);
    const line = world.db.rows("supplyListLine").find((l) => l.sku === "GLV-100")!;
    await updateSupplyListLine(world.actors.buyerA, { lineId: line.id as string, defaultQty: "8" });
    expect(line.defaultQty).toBe(8);
    await removeSupplyListLine(world.actors.buyerA, { lineId: line.id as string });
    expect(world.db.rows("supplyListLine").map((l) => l.sku)).toEqual(["GAU-200"]);
    const actions = state.audits.map((entry) => (entry as { action: string }).action);
    expect(actions).toEqual([
      "clinic.supply_list.created",
      "clinic.supply_list.line_added",
      "clinic.supply_list.line_added",
      "clinic.supply_list.line_updated",
      "clinic.supply_list.line_removed",
    ]);
    expect(listId).toBeTruthy();
  });

  it("marks a staff change as made on the clinic's behalf", async () => {
    await createSupplyList(world.actors.manager, {
      accountId: world.a.account.id,
      siteId: world.a.main.id,
      name: "Set up by staff",
    });
    await createSupplyList(world.actors.adminA, {
      accountId: world.a.account.id,
      siteId: world.a.main.id,
      name: "Set up by the clinic",
    });
    const flags = state.audits.map(
      (entry) => (entry as { afterData: { onBehalf: boolean } }).afterData.onBehalf,
    );
    expect(flags).toEqual([true, false]);
  });
});

describe("reorder drafts", () => {
  it("makes a draft from the list, with each line's price source and the shelf count as typed (WP-01)", async () => {
    const listId = await listWithLines(world);
    const { id } = await createDraftFromList(world.actors.buyerA, { listId, kind: "order" });
    const gloves = world.db.rows("reorderDraftLine").find((l) => l.sku === "GLV-100")!;
    await updateDraftLine(world.actors.buyerA, {
      lineId: gloves.id as string,
      requestedQty: "4",
      cabinetCount: "7",
    });
    const draft = await getReorderDraft(world.actors.buyerA, id);
    expect(draft.status).toBe("draft");
    expect(draft.kind).toBe("order");
    expect(draft.lines).toEqual([
      expect.objectContaining({
        sku: "GAU-200",
        requestedQty: 5,
        cabinetCountEntered: null,
        unitPrice: 4.25,
        priceSource: "list_unverified",
        lineTotal: 21.25,
      }),
      expect.objectContaining({
        sku: "GLV-100",
        requestedQty: 4,
        cabinetCountEntered: 7,
        unitPrice: 12.5,
        priceSource: "list_unverified",
        lineTotal: 50,
      }),
    ]);
    expect(draft.total).toBe(71.25);
    // The count is a record of what was typed: it changes no quantity.
    expect(draft.lines[1]!.requestedQty).toBe(4);
    expect(draft.canEdit).toBe(true);
    expect(draft.canSubmit).toBe(false);
    expect(draft.problems).toEqual([]);
  });

  it("refuses a bad quantity or shelf count and leaves the line as it was", async () => {
    const listId = await listWithLines(world);
    await createDraftFromList(world.actors.buyerA, { listId, kind: "quote" });
    const line = world.db.rows("reorderDraftLine")[0]!;
    const before = { ...line };
    const update = (requestedQty: string, cabinetCount: string) =>
      updateDraftLine(world.actors.buyerA, {
        lineId: line.id as string,
        requestedQty,
        cabinetCount,
      });
    await expect(update("0", "")).rejects.toThrow("whole quantity");
    await expect(update("2", "-1")).rejects.toThrow("shelf count");
    expect(line.requestedQty).toBe(before.requestedQty);
    expect(line.cabinetCountEntered ?? null).toBeNull();
    expect(world.db.rows("reorderDraft")[0]!.kind).toBe("quote");
  });

  it("will not start a draft from an empty list", async () => {
    const list = await createSupplyList(world.actors.buyerA, {
      accountId: world.a.account.id,
      siteId: world.a.main.id,
      name: "Empty",
    });
    await expect(
      createDraftFromList(world.actors.buyerA, { listId: list.id, kind: "order" }),
    ).rejects.toThrow("Add at least one product");
  });

  it("refuses to submit a draft with a line that has left the catalogue, naming it (WP-02)", async () => {
    const listId = await listWithLines(world);
    const { id } = await createDraftFromList(world.actors.buyerA, { listId, kind: "order" });
    world.gauze.product.deletedAt = new Date();
    const draft = await getReorderDraft(world.actors.adminA, id);
    expect(draft.lines.find((l) => l.sku === "GAU-200")!.available).toBe(false);
    expect(draft.problems).toEqual([
      "GAU-200 (Gauze pads) is no longer in the catalogue. Remove the line before submitting.",
    ]);
    await expect(submitDraft(world.actors.adminA, { draftId: id })).rejects.toThrow(
      "GAU-200 (Gauze pads) is no longer in the catalogue",
    );
    expect(world.db.rows("reorderDraft")[0]!.status).toBe("draft");
    expect(world.db.rows("approval")).toHaveLength(0);
    // Removing the line clears it.
    const gone = world.db.rows("reorderDraftLine").find((l) => l.sku === "GAU-200")!;
    await removeDraftLine(world.actors.buyerA, { lineId: gone.id as string });
    await expect(submitDraft(world.actors.adminA, { draftId: id })).resolves.toBeTruthy();
  });

  it("carries a line whose listing was already gone when the draft was made, unpriced", async () => {
    const listId = await listWithLines(world);
    world.gauze.product.deletedAt = new Date();
    const { id } = await createDraftFromList(world.actors.buyerA, { listId, kind: "order" });
    const line = world.db.rows("reorderDraftLine").find((l) => l.sku === "GAU-200")!;
    expect(line.variantId).toBeNull();
    expect(line.unitPriceAtDraft).toBe(0);
    const draft = await getReorderDraft(world.actors.buyerA, id);
    expect(draft.problems).toHaveLength(1);
  });

  it("has the admin submit: the buyer is told who can", async () => {
    const listId = await listWithLines(world);
    const { id } = await createDraftFromList(world.actors.buyerA, { listId, kind: "order" });
    await expect(submitDraft(world.actors.buyerA, { draftId: id })).rejects.toThrow(
      "submitted by the clinic's account admin",
    );
    expect(world.db.rows("reorderDraft")[0]!.status).toBe("draft");
  });

  it("submits with today's list price and opens one approval", async () => {
    const listId = await listWithLines(world);
    const { id } = await createDraftFromList(world.actors.buyerA, { listId, kind: "order" });
    // The storefront price moved after the draft was made.
    world.gloves.variant.price = 13;
    const { approvalId } = await submitDraft(world.actors.adminA, { draftId: id });

    const row = world.db.rows("reorderDraft")[0]!;
    expect(row.status).toBe("submitted");
    expect(row.submittedById).toBe(world.users.adminA.id);
    expect(row.approvalId).toBe(approvalId);
    expect(
      world.db.rows("reorderDraftLine").find((l) => l.sku === "GLV-100")!.unitPriceAtDraft,
    ).toBe(13);
    expect(world.db.rows("approval")).toEqual([
      expect.objectContaining({
        id: approvalId,
        approvalType: CLINIC_APPROVAL_TYPE,
        relatedEntityType: "ReorderDraft",
        relatedEntityId: id,
        requestedById: world.users.adminA.id,
        status: "pending",
      }),
    ]);
    const summary = world.db.rows("approval")[0]!.requestSummary as string;
    expect(summary).toContain("Alpha Clinic, Alpha Clinic main: 2 lines, 7 units");
    expect(summary).toContain("It places no order and changes nothing in a store.");

    // A second press, and any change, is refused while it waits.
    await expect(submitDraft(world.actors.adminA, { draftId: id })).rejects.toThrow(
      "can no longer be changed",
    );
    const lineId = world.db.rows("reorderDraftLine")[0]!.id as string;
    await expect(
      updateDraftLine(world.actors.adminA, { lineId, requestedQty: "9", cabinetCount: "" }),
    ).rejects.toThrow("can no longer be changed");
    await expect(cancelDraft(world.actors.adminA, { draftId: id })).rejects.toThrow(
      "can no longer be changed",
    );
    expect(world.db.rows("approval")).toHaveLength(1);
  });

  it("a change that races a submission loses", async () => {
    const listId = await listWithLines(world);
    const { id } = await createDraftFromList(world.actors.buyerA, { listId, kind: "order" });
    const line = world.db.rows("reorderDraftLine")[0]!;
    const before = line.requestedQty;
    // The draft is read as open, then submitted before the write begins.
    const drafts = state.db.prisma.reorderDraft as {
      findUnique: (args: unknown) => Promise<unknown>;
    };
    const findUnique = drafts.findUnique;
    drafts.findUnique = async (args: unknown) => {
      const found = await findUnique(args);
      world.db.rows("reorderDraft")[0]!.status = "submitted";
      return found;
    };
    const lineId = line.id as string;
    await expect(
      updateDraftLine(world.actors.buyerA, { lineId, requestedQty: "9", cabinetCount: "" }),
    ).rejects.toThrow("submitted while you were changing it");
    world.db.rows("reorderDraft")[0]!.status = "draft";
    await expect(removeDraftLine(world.actors.buyerA, { lineId })).rejects.toThrow(
      "submitted while you were changing it",
    );
    world.db.rows("reorderDraft")[0]!.status = "draft";
    await expect(setDraftNotes(world.actors.buyerA, { draftId: id, notes: "x" })).rejects.toThrow(
      "submitted while you were changing it",
    );
    world.db.rows("reorderDraft")[0]!.status = "draft";
    await expect(cancelDraft(world.actors.buyerA, { draftId: id })).rejects.toThrow(
      "changed while you were looking at it",
    );
    drafts.findUnique = findUnique;
    expect(line.requestedQty).toBe(before);
    expect(world.db.rows("reorderDraftLine")).toHaveLength(2);
    expect(world.db.rows("reorderDraft")[0]!.notes ?? null).toBeNull();
  });

  it("summarises the lines as they are once the draft is claimed, not as first read", async () => {
    const listId = await listWithLines(world);
    const { id } = await createDraftFromList(world.actors.buyerA, { listId, kind: "order" });
    // A line change lands after the submitter's page was read but before the claim.
    const drafts = state.db.prisma.reorderDraft as {
      updateMany: (args: unknown) => Promise<{ count: number }>;
    };
    const updateMany = drafts.updateMany;
    let once = true;
    drafts.updateMany = async (args: unknown) => {
      if (once) {
        once = false;
        world.db.rows("reorderDraftLine").find((l) => l.sku === "GLV-100")!.requestedQty = 40;
      }
      return updateMany(args);
    };
    await submitDraft(world.actors.adminA, { draftId: id });
    drafts.updateMany = updateMany;
    expect(world.db.rows("approval")[0]!.requestSummary).toContain("2 lines, 45 units");
    const audit = state.audits.at(-1) as { afterData: { units: number; total: number } };
    expect(audit.afterData.units).toBe(45);
    expect(audit.afterData.total).toBe(521.25);
  });

  it("undoes the claim when a line stops the submission", async () => {
    const listId = await listWithLines(world);
    const { id } = await createDraftFromList(world.actors.buyerA, { listId, kind: "order" });
    for (const line of world.db.rows("reorderDraftLine")) {
      await removeDraftLine(world.actors.buyerA, { lineId: line.id as string });
    }
    await expect(submitDraft(world.actors.adminA, { draftId: id })).rejects.toThrow(
      "This draft has no lines.",
    );
    expect(world.db.rows("reorderDraft")[0]!.status).toBe("draft");
    expect(world.db.rows("reorderDraft")[0]!.submittedById ?? null).toBeNull();
    expect(world.db.rows("approval")).toHaveLength(0);
  });

  it("will not submit for a suspended account or an inactive site", async () => {
    const listId = await listWithLines(world);
    const { id } = await createDraftFromList(world.actors.buyerA, { listId, kind: "order" });
    world.a.account.status = "suspended";
    await expect(submitDraft(world.actors.adminA, { draftId: id })).rejects.toThrow(
      "account is not active",
    );
    world.a.account.status = "active";
    world.a.main.active = false;
    await expect(submitDraft(world.actors.adminA, { draftId: id })).rejects.toThrow(
      "site is not active",
    );
    expect(world.db.rows("approval")).toHaveLength(0);
  });

  it("keeps staff who can only look, and a buyer of another site, from changing a draft", async () => {
    const listId = await listWithLines(world);
    const { id } = await createDraftFromList(world.actors.buyerA, { listId, kind: "order" });
    const lineId = world.db.rows("reorderDraftLine")[0]!.id as string;
    const listLineId = world.db.rows("supplyListLine")[0]!.id as string;
    for (const actor of [world.actors.viewer, world.actors.reviewer]) {
      await expect(
        updateDraftLine(actor, { lineId, requestedQty: "9", cabinetCount: "" }),
      ).rejects.toThrow(ClinicAccessError);
      await expect(removeDraftLine(actor, { lineId })).rejects.toThrow(ClinicAccessError);
      await expect(setDraftNotes(actor, { draftId: id, notes: "x" })).rejects.toThrow(
        ClinicAccessError,
      );
      await expect(cancelDraft(actor, { draftId: id })).rejects.toThrow(ClinicAccessError);
      await expect(createDraftFromList(actor, { listId, kind: "order" })).rejects.toThrow(
        ClinicAccessError,
      );
      await expect(
        updateSupplyListLine(actor, { lineId: listLineId, defaultQty: "9" }),
      ).rejects.toThrow(ClinicAccessError);
      await expect(removeSupplyListLine(actor, { lineId: listLineId })).rejects.toThrow(
        ClinicAccessError,
      );
    }
    expect(world.db.rows("reorderDraft")[0]!.status).toBe("draft");
    expect(world.db.rows("supplyListLine")).toHaveLength(2);
  });

  it("shows a buyer only the drafts and lists of their own sites", async () => {
    const { actors, a } = world;
    const second = await createSupplyList(actors.adminA, {
      accountId: a.account.id,
      siteId: a.second.id,
      name: "Second site list",
    });
    await addSupplyListLine(actors.adminA, {
      listId: second.id,
      variantId: world.tape.variant.id,
      defaultQty: "1",
    });
    await createDraftFromList(actors.adminA, { listId: second.id, kind: "order" });
    const mine = await listWithLines(world);
    await createDraftFromList(actors.buyerA, { listId: mine, kind: "order" });
    const buyerView = await getClinicAccount(actors.buyerA, a.account.id);
    expect(buyerView.drafts.map((d) => d.siteName)).toEqual(["Alpha Clinic main"]);
    expect(buyerView.supplyLists.map((l) => l.siteName)).toEqual(["Alpha Clinic main"]);
    const adminView = await getClinicAccount(actors.adminA, a.account.id);
    expect(adminView.drafts).toHaveLength(2);
  });

  it("keeps what the notes say out of the audit log", async () => {
    const listId = await listWithLines(world);
    const { id } = await createDraftFromList(world.actors.buyerA, { listId, kind: "order" });
    await setDraftNotes(world.actors.buyerA, { draftId: id, notes: "Deliver before noon" });
    expect(world.db.rows("reorderDraft")[0]!.notes).toBe("Deliver before noon");
    const entry = state.audits.at(-1) as { action: string; afterData: Record<string, unknown> };
    expect(entry.action).toBe("clinic.draft.notes_updated");
    expect(entry.afterData).toEqual({ noteChars: 19, onBehalf: false });
    await expect(
      setDraftNotes(world.actors.buyerA, { draftId: id, notes: "x".repeat(501) }),
    ).rejects.toThrow("up to 500 characters");
  });

  it("cancels an open draft and nothing else", async () => {
    const listId = await listWithLines(world);
    const { id } = await createDraftFromList(world.actors.buyerA, { listId, kind: "order" });
    await cancelDraft(world.actors.buyerA, { draftId: id });
    expect(world.db.rows("reorderDraft")[0]!.status).toBe("cancelled");
    await expect(cancelDraft(world.actors.buyerA, { draftId: id })).rejects.toThrow(
      ClinicValidationError,
    );
  });
});

describe("staff review", () => {
  const reviewer = () => ({ id: world.users.reviewer.id, permissions: REVIEWER });

  it("needs the approve permission (WP-03)", () => {
    expect(canUserApprove({ permissions: REVIEWER }, CLINIC_APPROVAL_TYPE)).toBe(true);
    expect(canUserApprove({ permissions: MANAGER }, CLINIC_APPROVAL_TYPE)).toBe(false);
    expect(canUserApprove({ permissions: [DOOR] }, CLINIC_APPROVAL_TYPE)).toBe(false);
  });

  it("approves a draft as a reviewed request", async () => {
    const { draftId, approvalId } = await submittedDraft(world);
    await approve({ approvalId, decisionNotes: "", actor: reviewer() });
    const row = world.db.rows("reorderDraft")[0]!;
    expect(row.status).toBe("approved");
    expect(row.decidedById).toBe(world.users.reviewer.id);
    expect(world.db.rows("approval")[0]!.status).toBe("approved");
    const view = await getReorderDraft(world.actors.adminA, draftId);
    expect(view.canEdit).toBe(false);
    expect(view.canSubmit).toBe(false);
    expect(state.audits.map((e) => (e as { action: string }).action)).toContain(
      "clinic.draft.approved",
    );
  });

  it("never lets the submitter decide their own draft, whatever they hold (WP-03)", async () => {
    const { approvalId } = await submittedDraft(world);
    const submitterWithEverything = {
      id: world.users.adminA.id,
      permissions: [...REVIEWER, ...MANAGER],
    };
    await expect(
      approve({ approvalId, decisionNotes: "", actor: submitterWithEverything }),
    ).rejects.toThrow("someone other than the person who submitted it");
    await expect(
      reject({ approvalId, decisionNotes: "no", actor: submitterWithEverything }),
    ).rejects.toThrow("someone other than the person who submitted it");
    expect(world.db.rows("approval")[0]!.status).toBe("pending");
    expect(world.db.rows("reorderDraft")[0]!.status).toBe("submitted");
  });

  it("refuses a decision from someone without the permission", async () => {
    const { approvalId } = await submittedDraft(world);
    await expect(
      approve({
        approvalId,
        decisionNotes: "",
        actor: { id: world.users.manager.id, permissions: MANAGER },
      }),
    ).rejects.toThrow("do not have permission");
    expect(world.db.rows("reorderDraft")[0]!.status).toBe("submitted");
  });

  it("returns a draft with the reason; the clinic changes it and submits again", async () => {
    const { draftId, approvalId } = await submittedDraft(world);
    await reject({ approvalId, decisionNotes: "Gauze quantity looks high", actor: reviewer() });
    let view = await getReorderDraft(world.actors.buyerA, draftId);
    expect(view.status).toBe("returned");
    expect(view.returnReason).toBe("Gauze quantity looks high");
    expect(view.canEdit).toBe(true);

    const gauze = world.db.rows("reorderDraftLine").find((l) => l.sku === "GAU-200")!;
    await updateDraftLine(world.actors.buyerA, {
      lineId: gauze.id as string,
      requestedQty: "3",
      cabinetCount: "2",
    });
    const again = await submitDraft(world.actors.adminA, { draftId });
    expect(again.approvalId).not.toBe(approvalId);
    view = await getReorderDraft(world.actors.adminA, draftId);
    expect(view.status).toBe("submitted");
    expect(view.returnReason).toBeNull();
    expect(world.db.rows("approval").map((a) => a.status)).toEqual(["rejected", "pending"]);
  });

  it("lets the submitter take a waiting draft back, and nobody else", async () => {
    const { draftId, approvalId } = await submittedDraft(world);
    await expect(withdraw({ approvalId, actorUserId: world.users.buyerA.id })).rejects.toThrow(
      "Only the original requester",
    );
    await withdraw({ approvalId, actorUserId: world.users.adminA.id });
    const row = world.db.rows("reorderDraft")[0]!;
    expect(row.status).toBe("draft");
    expect(row.submittedById).toBeNull();
    expect((await getReorderDraft(world.actors.buyerA, draftId)).canEdit).toBe(true);
  });

  it("will not decide a draft that is no longer waiting for that approval", async () => {
    const { approvalId } = await submittedDraft(world);
    // The draft moved on by another route while the approval stayed pending.
    world.db.rows("reorderDraft")[0]!.status = "cancelled";
    await expect(approve({ approvalId, decisionNotes: "", actor: reviewer() })).rejects.toThrow(
      "no longer waiting for this review",
    );
    expect(world.db.rows("approval")[0]!.status).toBe("pending");
  });

  it("needs sight of clinic accounts as well as the approve permission", async () => {
    const { approvalId } = await submittedDraft(world);
    const approveOnly = {
      id: world.users.reviewer.id,
      permissions: [PERMISSIONS.CLINIC_APPROVE_DRAFTS],
    };
    await expect(approve({ approvalId, decisionNotes: "", actor: approveOnly })).rejects.toThrow(
      "needs access to clinic accounts",
    );
    expect(
      buildClinicActor({ id: "u", permissions: [DOOR, PERMISSIONS.CLINIC_APPROVE_DRAFTS] }, [])
        .canApprove,
    ).toBe(false);
    expect(world.db.rows("approval")[0]!.status).toBe("pending");
  });

  it("settles the approval and the draft together or not at all", async () => {
    const { approvalId } = await submittedDraft(world);
    // The approval is pending when read, and withdrawn before the decision is written.
    const approvals = state.db.prisma.approval as {
      findUnique: (args: unknown) => Promise<unknown>;
    };
    const findUnique = approvals.findUnique;
    approvals.findUnique = async (args: unknown) => {
      const found = await findUnique(args);
      world.db.rows("approval")[0]!.status = "withdrawn";
      world.db.rows("reorderDraft")[0]!.status = "draft";
      approvals.findUnique = findUnique;
      return found;
    };
    await expect(approve({ approvalId, decisionNotes: "", actor: reviewer() })).rejects.toThrow(
      "no longer waiting for this review",
    );
    expect(world.db.rows("approval")[0]!.status).toBe("withdrawn");
    expect(world.db.rows("reorderDraft")[0]!.status).toBe("draft");
  });

  it("puts the approval back if the draft cannot be moved", async () => {
    const { approvalId } = await submittedDraft(world);
    const drafts = state.db.prisma.reorderDraft as {
      updateMany: (args: unknown) => Promise<{ count: number }>;
    };
    const updateMany = drafts.updateMany;
    drafts.updateMany = async () => ({ count: 0 });
    await expect(approve({ approvalId, decisionNotes: "", actor: reviewer() })).rejects.toThrow(
      "no longer waiting for this review",
    );
    await expect(withdraw({ approvalId, actorUserId: world.users.adminA.id })).rejects.toThrow(
      "no longer waiting for this review",
    );
    drafts.updateMany = updateMany;
    expect(world.db.rows("approval")[0]!.status).toBe("pending");
    expect(world.db.rows("reorderDraft")[0]!.status).toBe("submitted");
  });

  it("moves only the draft the approval was opened for", async () => {
    const first = await submittedDraft(world);
    await withdraw({ approvalId: first.approvalId, actorUserId: world.users.adminA.id });
    const again = await submitDraft(world.actors.adminA, { draftId: first.draftId });
    // The old approval row is put back to pending by hand: it must still move nothing.
    world.db.rows("approval").find((a) => a.id === first.approvalId)!.status = "pending";
    await expect(
      approve({ approvalId: first.approvalId, decisionNotes: "", actor: reviewer() }),
    ).rejects.toThrow("no longer waiting for this review");
    expect(world.db.rows("reorderDraft")[0]!.status).toBe("submitted");
    expect(world.db.rows("reorderDraft")[0]!.approvalId).toBe(again.approvalId);
  });

  it("keeps the reviewer's words out of the audit log", async () => {
    const { approvalId } = await submittedDraft(world);
    await reject({ approvalId, decisionNotes: "Gauze quantity looks high", actor: reviewer() });
    const entry = state.audits.find(
      (e) => (e as { action: string }).action === "approval.rejected",
    ) as { afterData: Record<string, unknown> };
    expect(entry.afterData).toEqual({
      status: "rejected",
      approvalType: CLINIC_APPROVAL_TYPE,
      decisionNoteChars: 25,
    });
    expect(JSON.stringify(state.audits)).not.toContain("Gauze quantity looks high");
    // A list's name is typed text too.
    expect(JSON.stringify(state.audits)).not.toContain("Monthly consumables");
  });

  it("lists and counts a clinic draft's approval only for those who may see it", async () => {
    await submittedDraft(world);
    world.db.add("approval", {
      approvalType: "report",
      status: "pending",
      requestedById: null,
      requestedAt: new Date(),
    });
    // The database stamps the request time; the stand-in does not.
    for (const row of world.db.rows("approval")) row.requestedAt ??= new Date();
    const seen = async (id: string | undefined, permissions: string[] | undefined) =>
      (await listApprovals({ view: "pending", currentUserId: id, viewerPermissions: permissions }))
        .map((row) => row.approvalType)
        .sort();
    expect(await seen(world.users.reviewer.id, REVIEWER)).toEqual([CLINIC_APPROVAL_TYPE, "report"]);
    expect(await seen(world.users.adminA.id, [DOOR])).toEqual([CLINIC_APPROVAL_TYPE, "report"]);
    expect(await seen(world.users.adminB.id, [DOOR])).toEqual(["report"]);
    expect(await seen(world.users.buyerA.id, [DOOR])).toEqual(["report"]);
    // With no viewer named, every clinic draft is left out.
    expect(await seen(undefined, undefined)).toEqual(["report"]);
    expect((await getApprovalCounts(world.users.adminB.id, [DOOR])).pending).toBe(1);
    expect((await getApprovalCounts(world.users.reviewer.id, REVIEWER)).pending).toBe(2);
    expect(approvalsVisibleWhere("u", STAFF)).toEqual({});
  });

  it("shows who may review and who may take back", async () => {
    const { draftId } = await submittedDraft(world);
    const as = (actor: ClinicActor) => getReorderDraft(actor, draftId);
    expect((await as(world.actors.reviewer)).canReview).toBe(true);
    expect((await as(world.actors.manager)).canReview).toBe(false);
    expect((await as(world.actors.adminA)).canReview).toBe(false);
    expect((await as(world.actors.adminA)).canWithdraw).toBe(true);
    expect((await as(world.actors.buyerA)).canWithdraw).toBe(false);
  });

  it("shows a clinic draft's approval only to staff who work every account and to its requester", () => {
    const approval = { approvalType: CLINIC_APPROVAL_TYPE, requestedById: "requester" };
    expect(approvalVisibleTo({ id: "staff", permissions: STAFF }, approval)).toBe(true);
    expect(approvalVisibleTo({ id: "requester", permissions: [DOOR] }, approval)).toBe(true);
    expect(approvalVisibleTo({ id: "other-clinic", permissions: [DOOR] }, approval)).toBe(false);
    // Every other approval type is as visible as it was.
    expect(
      approvalVisibleTo(
        { id: "anyone", permissions: [] },
        { approvalType: "report", requestedById: null },
      ),
    ).toBe(true);
  });
});

describe("what the module can and cannot do", () => {
  it("the whole journey touches only clinic tables, the catalogue it reads, and approvals", async () => {
    const { approvalId } = await submittedDraft(world);
    await approve({
      approvalId,
      decisionNotes: "",
      actor: { id: world.users.reviewer.id, permissions: REVIEWER },
    });
    // No order, order item, shipment, price log or sync table is ever read or written.
    expect(world.db.touched()).toEqual([
      "approval",
      "clinicAccount",
      "clinicAccountMember",
      "clinicSite",
      "product",
      "productVariant",
      "reorderDraft",
      "reorderDraftLine",
      "store",
      "supplyList",
      "supplyListLine",
      "user",
    ]);
  });
});

// -----------------------------------------------------------------------------
// Source guards
// -----------------------------------------------------------------------------

const SRC = join(__dirname, "../../..");
const ROOT = join(SRC, "..");
const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

const SERVICE_DIR = join(SRC, "server/services/clinic");
const PAGE_DIR = join(SRC, "app/(dashboard)/clinic");
const isTestFile = (file: string) => /(\.test\.ts|test-db\.ts)$/.test(file);
const MODULE_FILES = [...filesUnder(SERVICE_DIR), ...filesUnder(PAGE_DIR)].filter(
  (file) => !isTestFile(file),
);

const clinicSchema = (): string => {
  const schema = read(join(ROOT, "prisma/schema.prisma"));
  const start = schema.indexOf("// Clinic supply accounts: supply lists and reorder drafts");
  expect(start).toBeGreaterThan(0);
  return schema.slice(start);
};

describe("source guards (WP-06, WP-08)", () => {
  it("finds the module", () => {
    expect(MODULE_FILES.map((f) => f.slice(SRC.length + 1).replace(/\\/g, "/")).sort()).toEqual([
      "app/(dashboard)/clinic/accounts/[accountId]/page.tsx",
      "app/(dashboard)/clinic/actions.ts",
      "app/(dashboard)/clinic/drafts/[draftId]/page.tsx",
      "app/(dashboard)/clinic/forms.tsx",
      "app/(dashboard)/clinic/lists/[listId]/page.tsx",
      "app/(dashboard)/clinic/page.tsx",
      "server/services/clinic/access.ts",
      "server/services/clinic/draft-decision.ts",
      "server/services/clinic/drafts.ts",
      "server/services/clinic/rules.ts",
      "server/services/clinic/supply-lists.ts",
    ]);
  });

  it.each(MODULE_FILES)("%s has no route to a store, a supplier, a mailbox or a model", (file) => {
    const text = read(file);
    expect(text).not.toMatch(/@\/server\/integrations\//);
    expect(text).not.toMatch(/bigcommerce|mailchimp|quickbooks/i);
    expect(text).not.toMatch(/from "openai"|getOpenAiClient|@\/server\/ai\//);
    expect(text).not.toMatch(/\bfetch\(|inngest|playwright/i);
    expect(text).not.toMatch(/\.send\(|sendMail|sendEmail|sendCampaign/);
    expect(text).not.toMatch(/feature-flags|isFeatureOn/);
    // It never reads or writes an order, a shipment or a price in the store's tables.
    expect(text).not.toMatch(/prisma\.(order|orderItem|orderShipment|customer)\b/);
    expect(text).not.toMatch(/tx\.(order|orderItem|orderShipment|customer)\b/);
    expect(text).not.toMatch(/sale-rule|priceWritebackLog|\$executeRaw|\$queryRaw/);
  });

  it("imports only what it is allowed to: a new import must be added here on purpose", () => {
    const allowed = [
      /^@\/server\/audit$/,
      /^@\/server\/db\/client$/,
      /^@\/server\/permissions$/,
      /^@\/server\/services\/approvals$/,
      /^@\/server\/services\/clinic\/[\w-]+$/,
      /^@\/lib\/(permissions|format)$/,
      /^@\/components\/(ui|shell)\/[\w-]+$/,
      /^@prisma\/client$/,
      /^(react|next\/link|next\/navigation|next\/cache|lucide-react)$/,
      /^\.{1,2}\/[\w./-]+$/,
    ];
    for (const file of MODULE_FILES) {
      const imports = [...read(file).matchAll(/from "([^"]+)"/g)].map((match) => match[1]!);
      for (const name of imports) {
        expect(
          allowed.some((pattern) => pattern.test(name)),
          `${file} imports ${name}`,
        ).toBe(true);
      }
      expect(read(file), file).not.toMatch(/\bimport\(|\brequire\(/);
    }
    // The services reach the approvals table directly and never import the
    // approvals service, which imports one of them.
    for (const file of filesUnder(SERVICE_DIR).filter((f) => !isTestFile(f))) {
      expect(read(file), file).not.toContain("services/approvals");
    }
  });

  it("the approvals pages and the assistant apply the visibility rule", () => {
    const detail = read(join(SRC, "app/(dashboard)/approvals/[id]/page.tsx"));
    expect(detail).toContain("if (!approvalVisibleTo(user, approval)) notFound();");
    expect(detail).toContain('approvalVisibleTo({ id: "", permissions: [] }, approval)');
    const list = read(join(SRC, "app/(dashboard)/approvals/page.tsx"));
    expect(list).toContain("viewerPermissions: user.permissions");
    expect(list).toContain("getApprovalCounts(user.id, user.permissions)");
    const tools = read(join(SRC, "server/services/ai/assistant/tools.ts"));
    expect(tools).toContain("...approvalsVisibleWhere(ctx.userId, ctx.permissions)");
    expect(tools.match(/prisma\.approval\./g)).toHaveLength(1);
  });

  it("a decision from the draft page is bound to the submission the page showed", () => {
    const actions = read(join(PAGE_DIR, "actions.ts"));
    expect(actions).toContain('if (text(formData, "approvalId") !== approvalId) {');
    const forms = read(join(PAGE_DIR, "forms.tsx"));
    expect(
      forms.match(/<input type="hidden" name="approvalId" value=\{approvalId\} \/>/g),
    ).toHaveLength(2);
    // Only refusals written for the person deciding reach the browser.
    expect(actions).not.toMatch(/error instanceof Error \? error\.message/);
  });

  it("writes catalogue tables nowhere: products and variants are read only", () => {
    for (const file of MODULE_FILES) {
      expect(read(file)).not.toMatch(
        /(product|productVariant)\.(create|update|upsert|delete|createMany|updateMany|deleteMany)\(/,
      );
    }
  });

  it("holds nothing about the people a clinic looks after (WP-08)", () => {
    const words =
      /\b(patients?|diagnos\w*|prescri\w*|clinical|treatments?|appointments?|procedures?|medications?|symptoms?|conditions?|health record\w*)\b/i;
    for (const file of MODULE_FILES) {
      // The one sentence that tells people what not to type is the exception.
      const text = read(file)
        .split(NOTES_EXCLUSION_LABEL)
        .join("")
        .split(TYPED_TEXT_EXCLUSION_LABEL)
        .join("");
      expect(text, file).not.toMatch(words);
    }
    expect(clinicSchema()).not.toMatch(words);
    expect(
      read(join(ROOT, "prisma/migrations/20261230120000_clinic_supply_lists/migration.sql")),
    ).not.toMatch(words);
    expect(NOTES_EXCLUSION_LABEL).toBe(
      "Delivery and ordering notes only. Do not enter patient information.",
    );
  });

  it("has one free-text field on a draft, and the page shows the exclusion beside it", () => {
    const draftModel = clinicSchema().match(/model ReorderDraft \{[\s\S]*?\n\}/)![0];
    const lineModel = clinicSchema().match(/model ReorderDraftLine \{[\s\S]*?\n\}/)![0];
    // On the draft: the clinic's notes and the reviewer's return reason. On a line: none typed.
    expect(draftModel.match(/^\s+(notes|returnReason)\s+String\?/gm)).toHaveLength(2);
    // Every other field a person types words into carries the short label.
    expect(TYPED_TEXT_EXCLUSION_LABEL).toBe("Do not enter patient information.");
    expect(read(join(PAGE_DIR, "accounts/[accountId]/page.tsx"))).toContain(
      "label={TYPED_TEXT_EXCLUSION_LABEL}",
    );
    expect(lineModel).not.toMatch(/notes|comment|reason|message/i);
    const page = read(join(PAGE_DIR, "drafts/[draftId]/page.tsx"));
    expect(page).toContain("label={NOTES_EXCLUSION_LABEL}");
    const forms = read(join(PAGE_DIR, "forms.tsx"));
    expect(forms).toContain('<span className="text-xs text-muted-foreground">{label}</span>');
  });

  it("every page passes the module's door and loads the actor before reading", () => {
    const pages = MODULE_FILES.filter((file) => file.endsWith("page.tsx"));
    expect(pages).toHaveLength(4);
    for (const page of pages) {
      const text = read(page);
      expect(text).toContain("await requirePermission(PERMISSIONS.CLINIC_ACCESS);");
      expect(text).toContain("await loadClinicActor(user);");
      // Pages read through the service, never the database.
      expect(text).not.toMatch(/prisma|@\/server\/db/);
    }
  });

  it("every action passes the door, and none reaches the database itself", () => {
    const actions = read(join(PAGE_DIR, "actions.ts"));
    const exported = actions.match(/export async function \w+/g) ?? [];
    expect(exported).toHaveLength(9);
    expect(actions.match(/await actor\(\)/g)).toHaveLength(exported.length);
    expect(actions).toContain("await requirePermission(PERMISSIONS.CLINIC_ACCESS);");
    expect(actions).not.toMatch(/prisma|@\/server\/db/);
    // Only messages written for the person at the screen are returned from the service.
    expect(actions).toContain("if (error instanceof ClinicValidationError)");
    // A decision goes through the approvals service after the draft is read as the actor.
    expect(actions).toContain("approvalId = (await getReorderDraft(who, draftId)).approvalId;");
  });

  it("the client forms post only to the module's own actions", () => {
    const forms = read(join(PAGE_DIR, "forms.tsx"));
    expect(forms).toContain('"use client"');
    expect(forms).not.toMatch(/from "@\/server\//);
  });

  it("the clinic permissions exist, and the approval type needs its own", () => {
    expect([
      PERMISSIONS.CLINIC_ACCESS,
      PERMISSIONS.CLINIC_VIEW,
      PERMISSIONS.CLINIC_MANAGE_ACCOUNTS,
      PERMISSIONS.CLINIC_APPROVE_DRAFTS,
    ]).toEqual(["clinic.access", "clinic.view", "clinic.manage_accounts", "clinic.approve_drafts"]);
    const nav = read(join(SRC, "components/shell/nav-config.ts"));
    expect(nav).toMatch(
      /href: "\/clinic",\n\s+icon: \w+,\n\s+permission: PERMISSIONS\.CLINIC_ACCESS,/,
    );
  });

  it("no seeded role other than Super Admin is given a clinic permission", () => {
    const seed = read(join(ROOT, "prisma/seed/auth.ts"));
    expect(seed).not.toMatch(/CLINIC_/);
  });
});
