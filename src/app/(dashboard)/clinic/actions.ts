"use server";

/**
 * Clinic supply actions (CLN-02). Every action passes the module's door
 * (`clinic.access`) and loads the actor's memberships; the service then
 * checks the account and site rows of whatever id the form names. Nothing
 * here places an order or reaches a store.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import { ApprovalPermissionError, approve, reject, withdraw } from "@/server/services/approvals";
import { ClinicDraftDecisionError } from "@/server/services/clinic/draft-decision";
import { loadClinicActor, type ClinicActor } from "@/server/services/clinic/access";
import {
  cancelDraft,
  createDraftFromList,
  getReorderDraft,
  removeDraftLine,
  setDraftNotes,
  submitDraft,
  updateDraftLine,
} from "@/server/services/clinic/drafts";
import { ClinicAccessError, ClinicValidationError } from "@/server/services/clinic/rules";
import {
  addSupplyListLine,
  createSupplyList,
  removeSupplyListLine,
  updateSupplyListLine,
} from "@/server/services/clinic/supply-lists";

export type ClinicActionState = { error?: string; ok?: string } | undefined;

const text = (formData: FormData, key: string): string => String(formData.get(key) ?? "");

async function actor(): Promise<{
  actor: ClinicActor;
  user: { id: string; permissions: string[] };
}> {
  const user = await requirePermission(PERMISSIONS.CLINIC_ACCESS);
  return { actor: await loadClinicActor(user), user };
}

/** Only messages written for the person at the screen reach the browser. */
function failure(error: unknown): ClinicActionState {
  if (error instanceof ClinicValidationError) return { error: error.message };
  if (error instanceof ClinicAccessError) return { error: "That is not available to you." };
  throw error;
}

export async function createSupplyListAction(
  _previous: ClinicActionState,
  formData: FormData,
): Promise<ClinicActionState> {
  const { actor: who } = await actor();
  let listId: string;
  try {
    const list = await createSupplyList(who, {
      accountId: text(formData, "accountId"),
      siteId: text(formData, "siteId"),
      name: formData.get("name"),
    });
    listId = list.id;
  } catch (error) {
    return failure(error);
  }
  revalidatePath(`/clinic/accounts/${text(formData, "accountId")}`);
  redirect(`/clinic/lists/${listId}`);
}

export async function addSupplyListLineAction(
  _previous: ClinicActionState,
  formData: FormData,
): Promise<ClinicActionState> {
  const { actor: who } = await actor();
  const listId = text(formData, "listId");
  try {
    await addSupplyListLine(who, {
      listId,
      variantId: text(formData, "variantId"),
      defaultQty: formData.get("defaultQty"),
    });
  } catch (error) {
    return failure(error);
  }
  revalidatePath(`/clinic/lists/${listId}`);
  return { ok: "Added to the list." };
}

export async function updateSupplyListLineAction(
  _previous: ClinicActionState,
  formData: FormData,
): Promise<ClinicActionState> {
  const { actor: who } = await actor();
  try {
    const { listId } =
      formData.get("intent") === "remove"
        ? await removeSupplyListLine(who, { lineId: text(formData, "lineId") })
        : await updateSupplyListLine(who, {
            lineId: text(formData, "lineId"),
            defaultQty: formData.get("defaultQty"),
          });
    revalidatePath(`/clinic/lists/${listId}`);
  } catch (error) {
    return failure(error);
  }
  return { ok: formData.get("intent") === "remove" ? "Removed." : "Saved." };
}

export async function createDraftAction(
  _previous: ClinicActionState,
  formData: FormData,
): Promise<ClinicActionState> {
  const { actor: who } = await actor();
  let draftId: string;
  try {
    const draft = await createDraftFromList(who, {
      listId: text(formData, "listId"),
      kind: formData.get("kind"),
    });
    draftId = draft.id;
  } catch (error) {
    return failure(error);
  }
  revalidatePath("/clinic");
  redirect(`/clinic/drafts/${draftId}`);
}

export async function updateDraftLineAction(
  _previous: ClinicActionState,
  formData: FormData,
): Promise<ClinicActionState> {
  const { actor: who } = await actor();
  const remove = formData.get("intent") === "remove";
  try {
    const { draftId } = remove
      ? await removeDraftLine(who, { lineId: text(formData, "lineId") })
      : await updateDraftLine(who, {
          lineId: text(formData, "lineId"),
          requestedQty: formData.get("requestedQty"),
          cabinetCount: formData.get("cabinetCount"),
        });
    revalidatePath(`/clinic/drafts/${draftId}`);
  } catch (error) {
    return failure(error);
  }
  return { ok: remove ? "Removed." : "Saved." };
}

export async function setDraftNotesAction(
  _previous: ClinicActionState,
  formData: FormData,
): Promise<ClinicActionState> {
  const { actor: who } = await actor();
  const draftId = text(formData, "draftId");
  try {
    await setDraftNotes(who, { draftId, notes: formData.get("notes") });
  } catch (error) {
    return failure(error);
  }
  revalidatePath(`/clinic/drafts/${draftId}`);
  return { ok: "Notes saved." };
}

export async function submitDraftAction(
  _previous: ClinicActionState,
  formData: FormData,
): Promise<ClinicActionState> {
  const { actor: who } = await actor();
  const draftId = text(formData, "draftId");
  try {
    await submitDraft(who, { draftId });
  } catch (error) {
    return failure(error);
  }
  revalidatePath(`/clinic/drafts/${draftId}`);
  revalidatePath("/clinic");
  revalidatePath("/approvals");
  return { ok: "Submitted for review." };
}

export async function cancelDraftAction(
  _previous: ClinicActionState,
  formData: FormData,
): Promise<ClinicActionState> {
  const { actor: who } = await actor();
  const draftId = text(formData, "draftId");
  try {
    await cancelDraft(who, { draftId });
  } catch (error) {
    return failure(error);
  }
  revalidatePath(`/clinic/drafts/${draftId}`);
  revalidatePath("/clinic");
  return { ok: "Draft cancelled." };
}

/**
 * Review, return or take back a submitted draft. The decision itself is the
 * approvals service's: it checks the approve permission and that the
 * reviewer is not the submitter. This action first confirms the actor can
 * see the draft, so an approval id cannot be used to reach another account.
 */
export async function decideDraftAction(
  _previous: ClinicActionState,
  formData: FormData,
): Promise<ClinicActionState> {
  const { actor: who, user } = await actor();
  const draftId = text(formData, "draftId");
  const intent = text(formData, "intent");
  const notes = text(formData, "decisionNotes").trim();
  let approvalId: string | null;
  try {
    approvalId = (await getReorderDraft(who, draftId)).approvalId;
  } catch (error) {
    return failure(error);
  }
  if (!approvalId) return { error: "This draft is not waiting for review." };
  // The page carries the submission it showed. If the draft was taken back
  // and submitted again since, this is a different submission: the person
  // must look at it before deciding it.
  if (text(formData, "approvalId") !== approvalId) {
    return {
      error:
        "This draft was changed and submitted again since you opened it. Reload the page and review it as it is now.",
    };
  }
  if (intent === "return" && !notes) {
    return { error: "Say what needs to change so the clinic can correct the draft." };
  }
  try {
    if (intent === "approve") await approve({ approvalId, decisionNotes: notes, actor: user });
    else if (intent === "return") await reject({ approvalId, decisionNotes: notes, actor: user });
    else if (intent === "withdraw") await withdraw({ approvalId, actorUserId: user.id });
    else return { error: "Choose what to do with this draft." };
  } catch (error) {
    // Refusals written for the person deciding are shown; anything else is not.
    if (error instanceof ClinicDraftDecisionError || error instanceof ApprovalPermissionError) {
      return { error: error.message };
    }
    console.error("[clinic] decideDraftAction failed", error);
    return { error: "That could not be recorded. Reload the page and try again." };
  }
  revalidatePath(`/clinic/drafts/${draftId}`);
  revalidatePath("/clinic");
  return {
    ok:
      intent === "approve"
        ? "Draft approved."
        : intent === "return"
          ? "Draft returned to the clinic."
          : "Submission taken back.",
  };
}
