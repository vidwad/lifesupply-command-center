"use server";

/**
 * Supplier price update actions.
 *
 * Upload a supplier's sheet, review the proposed prices, approve or cancel.
 * Every action here writes SupplierPriceUpdate rows only. None contacts a
 * store: approving records a decision and changes no price.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { FEATURE_FLAGS } from "@/lib/feature-flags";
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission, userHasPermission } from "@/server/permissions";
import { requireFeature } from "@/server/services/feature-flags";
import { PricingValidationError } from "@/server/services/pricing/validation";
import {
  CostPlusInputError,
  ITEM_KINDS,
  parseMultiplier,
  parseReviewThreshold,
  parseRoundingMode,
  parseSupplierMarkers,
  type ItemKind,
} from "@/server/services/pricing/supplier-price-update/cost-plus";
import {
  loadSheetGrid,
  withSheetSlot,
} from "@/server/services/pricing/supplier-price-update/load-sheet";
import {
  PriceSheetError,
  readPriceSheet,
} from "@/server/services/pricing/supplier-price-update/price-sheet";
import {
  approveSupplierPriceUpdate,
  buildSupplierPriceUpdates,
  cancelSupplierPriceUpdate,
  decideApprovedSupplierPriceUpdateItems,
  decideSupplierPriceUpdateItems,
  type ItemDecision,
  type StoreTarget,
} from "@/server/services/pricing/supplier-price-update/service";

export type SupplierUpdateActionState = { error?: string; ok?: string } | undefined;

const BASE = "/products/pricing/supplier-updates";
const MULTIPLIER_PREFIX = "multiplier:";

/**
 * The interactive transaction ran out of time (Prisma P2028), or the
 * connection gave up waiting for it. Everything in it was rolled back, so
 * nothing was stored; the operator is told that in words instead of being
 * shown an error page.
 */
function isTransactionTimeout(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === "P2028" || code === "P2024" || code === "P1008";
}

function actionError(error: unknown): SupplierUpdateActionState {
  if (isTransactionTimeout(error)) {
    return {
      error:
        "The database took too long and nothing was saved. Try again in a few minutes; if it happens again, upload the sheet for one store at a time.",
    };
  }
  if (
    error instanceof PricingValidationError ||
    error instanceof CostPlusInputError ||
    error instanceof PriceSheetError
  ) {
    return { error: error.message };
  }
  throw error instanceof Error ? error : new Error("Unexpected error");
}

const text = (formData: FormData, key: string): string => String(formData.get(key) ?? "").trim();

export async function createSupplierPriceUpdateAction(
  _previous: SupplierUpdateActionState,
  formData: FormData,
): Promise<SupplierUpdateActionState> {
  const user = await requirePermission(PERMISSIONS.PRICING_CREATE_RUNS);
  // Before the file is touched: with the feature switched off, an upload is
  // refused without being read. The service checks again before it stores.
  await requireFeature(FEATURE_FLAGS.PRICING_INTELLIGENCE);

  let destination: string;
  try {
    const targets: StoreTarget[] = [];
    for (const [key, value] of formData.entries()) {
      if (!key.startsWith(MULTIPLIER_PREFIX)) continue;
      const raw = String(value ?? "").trim();
      if (!raw) continue;
      targets.push({
        storeId: key.slice(MULTIPLIER_PREFIX.length),
        multiplier: parseMultiplier(raw),
      });
    }
    if (targets.length === 0) {
      throw new PricingValidationError("Give a multiplier for at least one store.");
    }
    const rounding = parseRoundingMode(text(formData, "rounding") || "cent");
    const reviewThresholdPct = parseReviewThreshold(text(formData, "reviewThresholdPct"));
    const fullCatalogue = formData.get("fullCatalogue") === "on";
    const supplierMarkers = parseSupplierMarkers(text(formData, "supplierMarkers"));
    // An empty marker box is settled by the service: it uses the markers
    // known for the chosen supplier, and refuses when there are none.

    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      throw new PricingValidationError("Choose the supplier's price sheet to upload.");
    }
    const bytes = await file.arrayBuffer();
    const built = await withSheetSlot(async () => {
      const grid = await loadSheetGrid({
        fileName: file.name,
        bytes,
        sheetName: text(formData, "sheetName") || null,
      });
      const sheet = readPriceSheet(grid, {
        skuColumn: text(formData, "skuColumn") || null,
        costColumn: text(formData, "costColumn") || null,
        heavyFeeColumn: text(formData, "heavyFeeColumn") || null,
      });

      return buildSupplierPriceUpdates({
        actorUserId: user.id,
        fileName: file.name,
        sheet,
        supplierId: text(formData, "supplierId") || null,
        targets,
        rounding,
        reviewThresholdPct,
        fullCatalogue,
        supplierMarkers,
      });
    });
    destination = built.length === 1 ? `${BASE}/${built[0]!.id}` : BASE;
  } catch (error) {
    return actionError(error);
  }
  revalidatePath(BASE);
  redirect(destination);
}

const DECISIONS: readonly ItemDecision[] = ["include", "exclude", "restore"];
// Worded for all three kinds of line: including a price, adding a product
// and archiving a listing are one decision underneath.
const DECISION_DONE: Record<ItemDecision, string> = {
  include: "marked to go ahead",
  exclude: "set aside",
  restore: "put back to be decided",
};

export async function decideSupplierPriceUpdateItemsAction(
  _previous: SupplierUpdateActionState,
  formData: FormData,
): Promise<SupplierUpdateActionState> {
  const user = await requirePermission(PERMISSIONS.PRICING_REVIEW_RECOMMENDATIONS);
  const updateId = text(formData, "updateId");
  const decision = text(formData, "decision") as ItemDecision;
  const kind = text(formData, "kind");
  try {
    if (!DECISIONS.includes(decision)) throw new PricingValidationError("Unknown decision.");
    const input = {
      actorUserId: user.id,
      actorPermissions: user.permissions,
      updateId,
      decision,
      itemIds: formData.getAll("itemId").map(String),
      reason: text(formData, "reason") || null,
      kind: (ITEM_KINDS as readonly string[]).includes(kind) ? (kind as ItemKind) : null,
    };
    // After approval: deciding a line left undecided settles what a later
    // request to create or hide will cover, so it takes the approver's
    // permission as well as the reviewer's.
    const late = text(formData, "late") === "1";
    if (late && !userHasPermission(user, PERMISSIONS.PRICING_APPROVE_RECOMMENDATIONS)) {
      throw new PricingValidationError(
        "Deciding lines on an approved update needs the permission to approve price updates.",
      );
    }
    const changed = late
      ? await decideApprovedSupplierPriceUpdateItems(input)
      : await decideSupplierPriceUpdateItems(input);
    revalidatePath(`${BASE}/${updateId}`);
    return {
      ok:
        changed === 0
          ? "Nothing changed: no line was in a state that decision applies to."
          : `${changed.toLocaleString("en-CA")} line${changed === 1 ? "" : "s"} ${DECISION_DONE[decision]}.`,
    };
  } catch (error) {
    return actionError(error);
  }
}

export async function approveSupplierPriceUpdateAction(
  _previous: SupplierUpdateActionState,
  formData: FormData,
): Promise<SupplierUpdateActionState> {
  const user = await requirePermission(PERMISSIONS.PRICING_APPROVE_RECOMMENDATIONS);
  const updateId = text(formData, "updateId");
  try {
    const result = await approveSupplierPriceUpdate({
      actorUserId: user.id,
      actorPermissions: user.permissions,
      updateId,
    });
    revalidatePath(`${BASE}/${updateId}`);
    revalidatePath(BASE);
    return {
      ok:
        `Approved ${result.ready.toLocaleString("en-CA")} line${result.ready === 1 ? "" : "s"}. No price has been changed in the store and no listing has been added or archived.` +
        (result.waiting > 0
          ? ` ${result.waiting.toLocaleString("en-CA")} line${result.waiting === 1 ? " was" : "s were"} still waiting for review and ${result.waiting === 1 ? "is" : "are"} not part of the approval.`
          : ""),
    };
  } catch (error) {
    return actionError(error);
  }
}

export async function cancelSupplierPriceUpdateAction(
  _previous: SupplierUpdateActionState,
  formData: FormData,
): Promise<SupplierUpdateActionState> {
  const user = await requirePermission(PERMISSIONS.PRICING_CREATE_RUNS);
  const updateId = text(formData, "updateId");
  try {
    await cancelSupplierPriceUpdate({
      actorUserId: user.id,
      actorPermissions: user.permissions,
      updateId,
    });
    revalidatePath(`${BASE}/${updateId}`);
    revalidatePath(BASE);
    return { ok: "Price update cancelled." };
  } catch (error) {
    return actionError(error);
  }
}
