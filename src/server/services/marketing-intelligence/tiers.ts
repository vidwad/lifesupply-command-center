/**
 * Product tiers, A to E, with approval (MI-04h, docs/49 §18; owner approval
 * 2027-01-02). Writes only `product_tiers` and the audit log; reaches no
 * store, platform or model.
 *
 * A person proposes a tier for a product; another person approves or rejects
 * it. Nobody approves their own proposal except a Super Admin (owner
 * decision 2027-01-01), and a Super Admin's proposal is decided only by a
 * Super Admin. Only an approved tier counts; approving one supersedes the
 * product's earlier approved tier, and a new proposal supersedes an open
 * one. Nothing is deleted. Permission (`marketing.manage_targets`) is checked
 * by the caller.
 */
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";
import { isSuperAdmin, mayChangeWorkOf } from "@/server/services/super-admin";

export const TIERS = {
  A: {
    label: "A · Lead",
    meaning: "The products to advertise most; stock and margin to support it",
  },
  B: { label: "B · Core", meaning: "Steady sellers worth advertising to target" },
  C: { label: "C · Support", meaning: "Advertised where they pay back; not pushed" },
  D: { label: "D · Long tail", meaning: "Advertised only where clearly profitable" },
  E: { label: "E · Do not advertise", meaning: "Kept out of paid campaigns" },
} as const;
export type Tier = keyof typeof TIERS;

export class TierError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TierError";
  }
}

const isTier = (value: string): value is Tier => Object.hasOwn(TIERS, value);

/** Proposes a tier for a product; an open proposal for it is superseded. */
export async function proposeTier(args: {
  actorUserId: string;
  actorPermissions: readonly string[];
  productId: string;
  tier: string;
  reason: string | null;
}): Promise<string> {
  if (!isTier(args.tier)) throw new TierError("Choose a tier from A to E.");
  const reason = args.reason?.trim().slice(0, 500) || null;
  const product = await prisma.product.findFirst({
    where: { id: args.productId, deletedAt: null },
    select: { id: true },
  });
  if (!product) throw new TierError("That product is no longer in the store.");
  const result = await prisma
    .$transaction(
      async (tx) => {
        const open = await tx.productTier.findMany({
          where: { productId: product.id, status: "proposed" },
          select: { id: true, proposedById: true, tier: true },
        });
        if (
          !(await mayChangeWorkOf(
            args.actorPermissions,
            open.map((o) => o.proposedById),
          ))
        ) {
          throw new TierError(
            "A Super Admin proposed a tier for this product, so only a Super Admin can replace the proposal.",
          );
        }
        if (open.length) {
          await tx.productTier.updateMany({
            where: { id: { in: open.map((o) => o.id) }, status: "proposed" },
            data: { status: "superseded", supersededAt: new Date() },
          });
        }
        const created = await tx.productTier.create({
          data: {
            productId: product.id,
            tier: args.tier,
            reason,
            proposedById: args.actorUserId,
          },
          select: { id: true },
        });
        return { id: created.id, replaced: open.map((o) => o.id) };
      },
      { isolationLevel: "Serializable" },
    )
    .catch(retryable);
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "marketing.tier_proposed",
    entityType: "Product",
    entityId: product.id,
    afterData: { tierId: result.id, tier: args.tier, reason, replacedProposals: result.replaced },
  });
  return result.id;
}

/** Approves or rejects a proposal. */
export async function decideTier(args: {
  actorUserId: string;
  actorPermissions: readonly string[];
  tierId: string;
  decision: "approve" | "reject";
  note: string | null;
}): Promise<void> {
  const note = args.note?.trim().slice(0, 500) || null;
  if (args.decision === "reject" && !note) {
    throw new TierError("Say why the proposal is rejected, so the proposer knows.");
  }
  const proposal = await prisma.productTier.findUnique({
    where: { id: args.tierId },
    select: { id: true, productId: true, tier: true, status: true, proposedById: true },
  });
  if (!proposal || proposal.status !== "proposed") {
    throw new TierError("That proposal has already been decided or replaced.");
  }
  // Nobody decides their own proposal, except a Super Admin.
  if (proposal.proposedById === args.actorUserId && !isSuperAdmin(args.actorPermissions)) {
    throw new TierError("Someone else must decide your proposal.");
  }
  if (!(await mayChangeWorkOf(args.actorPermissions, [proposal.proposedById]))) {
    throw new TierError("A Super Admin proposed this tier, so only a Super Admin can decide it.");
  }
  const now = new Date();
  const superseded = await prisma
    .$transaction(
      async (tx) => {
        // Everything the decision rests on is read first, so a refusal
        // writes nothing.
        const earlier =
          args.decision === "approve"
            ? await tx.productTier.findMany({
                where: {
                  productId: proposal.productId,
                  status: "approved",
                  id: { not: proposal.id },
                },
                select: { id: true, proposedById: true, decidedById: true },
              })
            : [];
        // A tier a Super Admin proposed or approved is replaced only by a
        // Super Admin (owner decisions, 2026-12-31 and 2027-01-01).
        if (
          !(await mayChangeWorkOf(
            args.actorPermissions,
            earlier.flatMap((e) => [e.proposedById, e.decidedById]),
          ))
        ) {
          throw new TierError(
            "A Super Admin set this product's current tier, so only a Super Admin can replace it.",
          );
        }
        const decided = await tx.productTier.updateMany({
          where: { id: proposal.id, status: "proposed" },
          data: {
            status: args.decision === "approve" ? "approved" : "rejected",
            decidedById: args.actorUserId,
            decidedAt: now,
            decisionNote: note,
          },
        });
        if (decided.count !== 1) {
          throw new TierError("That proposal was decided or replaced a moment ago.");
        }
        if (earlier.length) {
          await tx.productTier.updateMany({
            where: { id: { in: earlier.map((e) => e.id) }, status: "approved" },
            data: { status: "superseded", supersededAt: now },
          });
        }
        return earlier.map((e) => e.id);
      },
      { isolationLevel: "Serializable" },
    )
    .catch(retryable);
  await writeAudit({
    actorUserId: args.actorUserId,
    action: args.decision === "approve" ? "marketing.tier_approved" : "marketing.tier_rejected",
    entityType: "Product",
    entityId: proposal.productId,
    afterData: { tierId: proposal.id, tier: proposal.tier, note, supersededTiers: superseded },
  });
}

function retryable(error: unknown): never {
  if (error instanceof TierError) throw error;
  if ((error as { code?: string })?.code === "P2034") {
    throw new TierError(
      "Someone changed this product's tier at the same moment. Look again and retry.",
    );
  }
  throw error;
}

/** The approved tier of each of these products. */
export async function approvedTiers(productIds: readonly string[]): Promise<Map<string, Tier>> {
  if (productIds.length === 0) return new Map();
  const rows = await prisma.productTier.findMany({
    where: { productId: { in: [...productIds] }, status: "approved" },
    select: { productId: true, tier: true, decidedAt: true },
    orderBy: { decidedAt: "desc" },
  });
  const out = new Map<string, Tier>();
  for (const r of rows) if (!out.has(r.productId) && isTier(r.tier)) out.set(r.productId, r.tier);
  return out;
}

/** The store's products for the tier page: searched, or those already tiered or proposed. */
export async function listTierProducts(input: { storeId: string; query: string }) {
  const q = input.query.trim();
  const products = await prisma.product.findMany({
    where: {
      deletedAt: null,
      storeId: input.storeId,
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: "insensitive" as const } },
              { sku: { contains: q, mode: "insensitive" as const } },
            ],
          }
        : { tiers: { some: { status: { in: ["approved", "proposed"] } } } }),
    },
    select: { id: true, name: true, sku: true },
    orderBy: [{ deletedAt: "asc" }, { name: "asc" }],
    take: 50,
  });
  const ids = products.map((p) => p.id);
  const [approved, open] = await Promise.all([
    approvedTiers(ids),
    ids.length
      ? prisma.productTier.findMany({
          where: { productId: { in: ids }, status: "proposed" },
          select: {
            id: true,
            productId: true,
            tier: true,
            reason: true,
            proposedById: true,
            proposedAt: true,
          },
        })
      : Promise.resolve([]),
  ]);
  const openBy = new Map(open.map((o) => [o.productId, o]));
  return products.map((p) => ({
    ...p,
    approved: approved.get(p.id) ?? null,
    proposal: openBy.get(p.id) ?? null,
  }));
}

/** Open proposals across the store, oldest first, for the approvals list. */
export async function listOpenProposals(storeId: string) {
  const rows = await prisma.productTier.findMany({
    where: { status: "proposed", product: { storeId, deletedAt: null } },
    select: {
      id: true,
      tier: true,
      reason: true,
      proposedById: true,
      proposedAt: true,
      product: { select: { id: true, name: true, sku: true } },
    },
    orderBy: { proposedAt: "asc" },
    take: 200,
  });
  const userIds = [...new Set(rows.map((r) => r.proposedById).filter((v): v is string => !!v))];
  const users = userIds.length
    ? await prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, name: true },
      })
    : [];
  const name = new Map(users.map((u) => [u.id, u.name ?? "A user with no name"]));
  return rows.map((r) => ({
    ...r,
    proposedBy: r.proposedById ? (name.get(r.proposedById) ?? "Former user") : "Unknown",
  }));
}
