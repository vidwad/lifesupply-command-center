/**
 * Clinic accounts and their standing supply lists (CLN-02).
 *
 * Every function takes the actor and checks the account and site rows
 * itself: a list id from another account answers exactly as a list that
 * does not exist. This module reads the synced catalogue and writes only
 * the clinic tables and the audit log. It has no route to a store.
 */
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";

import {
  accountScope,
  actsOnBehalf,
  assertEditsSite,
  assertSeesSite,
  canEditSite,
  canSeeAccount,
  visibleSiteIds,
  type ClinicActor,
} from "./access";
import {
  ClinicAccessError,
  ClinicValidationError,
  MAX_LIST_LINES,
  MAX_QUANTITY,
  MIN_SEARCH_CHARS,
  SEARCH_RESULTS,
  cleanName,
  parseQuantity,
} from "./rules";

// -----------------------------------------------------------------------------
// Accounts
// -----------------------------------------------------------------------------

export type ClinicAccountRow = {
  id: string;
  name: string;
  storeName: string;
  status: string;
  isSynthetic: boolean;
  sites: number;
  supplyLists: number;
  draftsOpen: number;
  draftsWaiting: number;
};

export async function listClinicAccounts(actor: ClinicActor): Promise<ClinicAccountRow[]> {
  const accounts = await prisma.clinicAccount.findMany({
    where: accountScope(actor),
    orderBy: [{ name: "asc" }, { id: "asc" }],
    take: 200,
    select: {
      id: true,
      name: true,
      status: true,
      isSynthetic: true,
      store: { select: { name: true } },
      _count: { select: { sites: true, supplyLists: true } },
    },
  });
  if (accounts.length === 0) return [];
  const drafts = await prisma.reorderDraft.groupBy({
    by: ["clinicAccountId", "status"],
    where: {
      clinicAccountId: { in: accounts.map((a) => a.id) },
      status: { in: ["draft", "returned", "submitted"] },
    },
    _count: { _all: true },
  });
  const count = (accountId: string, statuses: string[]) =>
    drafts
      .filter((d) => d.clinicAccountId === accountId && statuses.includes(d.status))
      .reduce((sum, d) => sum + d._count._all, 0);
  return accounts.map((a) => ({
    id: a.id,
    name: a.name,
    storeName: a.store.name,
    status: a.status,
    isSynthetic: a.isSynthetic,
    sites: a._count.sites,
    supplyLists: a._count.supplyLists,
    // A buyer's counts cover the whole account: a count names no site.
    draftsOpen: count(a.id, ["draft", "returned"]),
    draftsWaiting: count(a.id, ["submitted"]),
  }));
}

export type ClinicAccountDetail = {
  id: string;
  name: string;
  storeName: string;
  status: string;
  isSynthetic: boolean;
  termsReference: string | null;
  /** The actor's own role in the account, or null for staff who are not members. */
  myRole: "buyer" | "admin" | null;
  sites: { id: string; name: string; active: boolean; canEdit: boolean }[];
  /** Names and roles only, and only for the clinic's admin and staff. */
  members: { name: string; role: "buyer" | "admin" }[] | null;
  supplyLists: { id: string; name: string; siteName: string; lines: number }[];
  drafts: {
    id: string;
    kind: "order" | "quote";
    status: string;
    siteName: string;
    listName: string | null;
    lines: number;
    updatedAt: Date;
  }[];
};

export async function getClinicAccount(
  actor: ClinicActor,
  accountId: string,
): Promise<ClinicAccountDetail> {
  if (!canSeeAccount(actor, accountId)) throw new ClinicAccessError();
  const account = await prisma.clinicAccount.findUnique({
    where: { id: accountId },
    select: {
      id: true,
      name: true,
      status: true,
      isSynthetic: true,
      termsReference: true,
      store: { select: { name: true } },
    },
  });
  if (!account) throw new ClinicAccessError();
  const visible = visibleSiteIds(actor, accountId);
  const siteWhere = visible == null ? {} : { id: { in: visible } };
  const siteScope = visible == null ? {} : { siteId: { in: visible } };
  const membership = actor.memberships.find((m) => m.clinicAccountId === accountId) ?? null;

  const sites = await prisma.clinicSite.findMany({
    where: { clinicAccountId: accountId, ...siteWhere },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: { id: true, name: true, active: true },
  });
  const supplyLists = await prisma.supplyList.findMany({
    where: { clinicAccountId: accountId, ...siteScope },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    take: 100,
    select: {
      id: true,
      name: true,
      site: { select: { name: true } },
      _count: { select: { lines: true } },
    },
  });
  const drafts = await prisma.reorderDraft.findMany({
    where: { clinicAccountId: accountId, ...siteScope },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: 50,
    select: {
      id: true,
      kind: true,
      status: true,
      updatedAt: true,
      site: { select: { name: true } },
      supplyList: { select: { name: true } },
      _count: { select: { lines: true } },
    },
  });
  const showMembers = actor.isStaff || membership?.role === "admin";
  const members = showMembers
    ? await prisma.clinicAccountMember.findMany({
        where: { clinicAccountId: accountId },
        orderBy: [{ role: "asc" }, { createdAt: "asc" }],
        select: { role: true, user: { select: { name: true } } },
      })
    : null;

  return {
    id: account.id,
    name: account.name,
    storeName: account.store.name,
    status: account.status,
    isSynthetic: account.isSynthetic,
    termsReference: account.termsReference,
    myRole: membership?.role ?? null,
    sites: sites.map((s) => ({ ...s, canEdit: canEditSite(actor, accountId, s.id) })),
    members: members?.map((m) => ({ name: m.user.name ?? "Unnamed user", role: m.role })) ?? null,
    supplyLists: supplyLists.map((l) => ({
      id: l.id,
      name: l.name,
      siteName: l.site.name,
      lines: l._count.lines,
    })),
    drafts: drafts.map((d) => ({
      id: d.id,
      kind: d.kind,
      status: d.status,
      siteName: d.site.name,
      listName: d.supplyList?.name ?? null,
      lines: d._count.lines,
      updatedAt: d.updatedAt,
    })),
  };
}

// -----------------------------------------------------------------------------
// Supply lists
// -----------------------------------------------------------------------------

export async function createSupplyList(
  actor: ClinicActor,
  input: { accountId: string; siteId: string; name: unknown },
): Promise<{ id: string }> {
  const name = cleanName(input.name);
  if (!name) throw new ClinicValidationError("Give the list a name of up to 80 characters.");
  const site = await prisma.clinicSite.findFirst({
    where: { id: input.siteId, clinicAccountId: input.accountId },
    select: { id: true, active: true, account: { select: { status: true } } },
  });
  if (!site) throw new ClinicAccessError();
  assertEditsSite(actor, input.accountId, site.id);
  if (!site.active || site.account.status !== "active") {
    throw new ClinicValidationError("That site is not active.");
  }
  const list = await prisma.supplyList.create({
    data: {
      clinicAccountId: input.accountId,
      siteId: site.id,
      name,
      createdById: actor.userId,
    },
    select: { id: true },
  });
  await writeAudit({
    actorUserId: actor.userId,
    action: "clinic.supply_list.created",
    entityType: "SupplyList",
    entityId: list.id,
    afterData: {
      clinicAccountId: input.accountId,
      siteId: site.id,
      // The name is typed text: the log records its length, not its words.
      nameChars: name.length,
      onBehalf: actsOnBehalf(actor, input.accountId),
    },
  });
  return list;
}

export type SupplyListLineView = {
  id: string;
  productName: string;
  sku: string;
  packDescription: string | null;
  defaultQty: number;
  /** The list price now, or null when the listing has left the catalogue. */
  listPrice: number | null;
  available: boolean;
};

export type SupplyListDetail = {
  id: string;
  name: string;
  accountId: string;
  accountName: string;
  siteId: string;
  siteName: string;
  storeName: string;
  canEdit: boolean;
  lines: SupplyListLineView[];
};

/** The list with its account, refused unless the actor sees its site. */
async function loadList(actor: ClinicActor, listId: string) {
  const list = await prisma.supplyList.findUnique({
    where: { id: listId },
    select: {
      id: true,
      name: true,
      clinicAccountId: true,
      siteId: true,
      site: { select: { name: true, active: true } },
      account: {
        select: { name: true, status: true, storeId: true, store: { select: { name: true } } },
      },
    },
  });
  if (!list) throw new ClinicAccessError();
  assertSeesSite(actor, list.clinicAccountId, list.siteId);
  return list;
}

export async function getSupplyList(actor: ClinicActor, listId: string): Promise<SupplyListDetail> {
  const list = await loadList(actor, listId);
  const lines = await prisma.supplyListLine.findMany({
    where: { supplyListId: list.id },
    orderBy: [{ productName: "asc" }, { id: "asc" }],
    select: {
      id: true,
      productName: true,
      sku: true,
      packDescription: true,
      defaultQty: true,
      variant: { select: { price: true, product: { select: { deletedAt: true } } } },
    },
  });
  return {
    id: list.id,
    name: list.name,
    accountId: list.clinicAccountId,
    accountName: list.account.name,
    siteId: list.siteId,
    siteName: list.site.name,
    storeName: list.account.store.name,
    canEdit: canEditSite(actor, list.clinicAccountId, list.siteId),
    lines: lines.map((line) => {
      const available = line.variant != null && line.variant.product.deletedAt == null;
      return {
        id: line.id,
        productName: line.productName,
        sku: line.sku,
        packDescription: line.packDescription,
        defaultQty: line.defaultQty,
        listPrice: available && line.variant ? Number(line.variant.price) : null,
        available,
      };
    }),
  };
}

export type ListableVariant = {
  variantId: string;
  productName: string;
  sku: string;
  packDescription: string | null;
  listPrice: number;
  onList: boolean;
};

/**
 * Listings of the account's own store that match a SKU or a name. Another
 * store's catalogue is never offered: listing ids and SKUs repeat
 * across stores.
 */
export async function searchListableVariants(
  actor: ClinicActor,
  listId: string,
  query: string,
): Promise<ListableVariant[]> {
  const list = await loadList(actor, listId);
  const text = query.trim();
  if (text.length < MIN_SEARCH_CHARS) return [];
  const variants = await prisma.productVariant.findMany({
    where: {
      product: { storeId: list.account.storeId, deletedAt: null },
      OR: [
        { sku: { contains: text, mode: "insensitive" } },
        { product: { name: { contains: text, mode: "insensitive" } } },
      ],
    },
    orderBy: [{ sku: "asc" }, { id: "asc" }],
    take: SEARCH_RESULTS,
    select: {
      id: true,
      sku: true,
      optionSummary: true,
      price: true,
      product: { select: { name: true } },
    },
  });
  if (variants.length === 0) return [];
  const onList = await prisma.supplyListLine.findMany({
    where: { supplyListId: list.id, variantId: { in: variants.map((v) => v.id) } },
    select: { variantId: true },
  });
  const taken = new Set(onList.map((line) => line.variantId));
  return variants.map((v) => ({
    variantId: v.id,
    productName: v.product.name,
    sku: v.sku,
    packDescription: v.optionSummary,
    listPrice: Number(v.price),
    onList: taken.has(v.id),
  }));
}

function requireQuantity(value: unknown): number {
  const quantity = parseQuantity(value);
  if (quantity == null) {
    throw new ClinicValidationError(`Enter a whole quantity from 1 to ${MAX_QUANTITY}.`);
  }
  return quantity;
}

export async function addSupplyListLine(
  actor: ClinicActor,
  input: { listId: string; variantId: string; defaultQty: unknown },
): Promise<{ id: string }> {
  const list = await loadList(actor, input.listId);
  assertEditsSite(actor, list.clinicAccountId, list.siteId);
  const defaultQty = requireQuantity(input.defaultQty);
  // The variant must be a live listing of the account's own store.
  const variant = await prisma.productVariant.findFirst({
    where: {
      id: input.variantId,
      product: { storeId: list.account.storeId, deletedAt: null },
    },
    select: {
      id: true,
      sku: true,
      optionSummary: true,
      productId: true,
      product: { select: { name: true } },
    },
  });
  if (!variant) {
    throw new ClinicValidationError("That product is not in this account's store catalogue.");
  }
  const existing = await prisma.supplyListLine.count({ where: { supplyListId: list.id } });
  if (existing >= MAX_LIST_LINES) {
    throw new ClinicValidationError(`A supply list holds at most ${MAX_LIST_LINES} lines.`);
  }
  const duplicate = await prisma.supplyListLine.findFirst({
    where: { supplyListId: list.id, variantId: variant.id },
    select: { id: true },
  });
  if (duplicate) throw new ClinicValidationError(`${variant.sku} is already on this list.`);
  const line = await prisma.supplyListLine.create({
    data: {
      supplyListId: list.id,
      productId: variant.productId,
      variantId: variant.id,
      productName: variant.product.name,
      sku: variant.sku,
      // Copied from the store's own wording for the variant, never typed.
      packDescription: variant.optionSummary,
      defaultQty,
    },
    select: { id: true },
  });
  await writeAudit({
    actorUserId: actor.userId,
    action: "clinic.supply_list.line_added",
    entityType: "SupplyList",
    entityId: list.id,
    afterData: {
      lineId: line.id,
      sku: variant.sku,
      defaultQty,
      onBehalf: actsOnBehalf(actor, list.clinicAccountId),
    },
  });
  return line;
}

/** The line with its list, refused unless the actor may change the list's site. */
async function loadEditableLine(actor: ClinicActor, lineId: string) {
  const line = await prisma.supplyListLine.findUnique({
    where: { id: lineId },
    select: {
      id: true,
      sku: true,
      defaultQty: true,
      supplyList: { select: { id: true, clinicAccountId: true, siteId: true } },
    },
  });
  if (!line) throw new ClinicAccessError();
  assertEditsSite(actor, line.supplyList.clinicAccountId, line.supplyList.siteId);
  return line;
}

export async function updateSupplyListLine(
  actor: ClinicActor,
  input: { lineId: string; defaultQty: unknown },
): Promise<{ listId: string }> {
  const line = await loadEditableLine(actor, input.lineId);
  const defaultQty = requireQuantity(input.defaultQty);
  if (defaultQty !== line.defaultQty) {
    await prisma.supplyListLine.update({ where: { id: line.id }, data: { defaultQty } });
    await writeAudit({
      actorUserId: actor.userId,
      action: "clinic.supply_list.line_updated",
      entityType: "SupplyList",
      entityId: line.supplyList.id,
      beforeData: { lineId: line.id, sku: line.sku, defaultQty: line.defaultQty },
      afterData: {
        defaultQty,
        onBehalf: actsOnBehalf(actor, line.supplyList.clinicAccountId),
      },
    });
  }
  return { listId: line.supplyList.id };
}

export async function removeSupplyListLine(
  actor: ClinicActor,
  input: { lineId: string },
): Promise<{ listId: string }> {
  const line = await loadEditableLine(actor, input.lineId);
  await prisma.supplyListLine.delete({ where: { id: line.id } });
  await writeAudit({
    actorUserId: actor.userId,
    action: "clinic.supply_list.line_removed",
    entityType: "SupplyList",
    entityId: line.supplyList.id,
    beforeData: { lineId: line.id, sku: line.sku, defaultQty: line.defaultQty },
    afterData: { onBehalf: actsOnBehalf(actor, line.supplyList.clinicAccountId) },
  });
  return { listId: line.supplyList.id };
}
