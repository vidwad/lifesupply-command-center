"use client";

import { useActionState } from "react";
import { Check, ClipboardCheck, Loader2, Plus, Send, Trash2, Undo2, X } from "lucide-react";

import { Button } from "@/components/ui/button";

import {
  addSupplyListLineAction,
  cancelDraftAction,
  createDraftAction,
  createSupplyListAction,
  decideDraftAction,
  setDraftNotesAction,
  submitDraftAction,
  updateDraftLineAction,
  updateSupplyListLineAction,
  type ClinicActionState,
} from "./actions";

const FIELD = "h-9 rounded-md border border-input bg-background px-2 text-sm";
const NUMBER = `${FIELD} w-20`;

function Feedback({ state }: { state: ClinicActionState }): React.JSX.Element | null {
  if (state?.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {state.error}
      </p>
    );
  }
  if (state?.ok) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {state.ok}
      </p>
    );
  }
  return null;
}

const Spinner = ({ on, children }: { on: boolean; children: React.ReactNode }) =>
  on ? <Loader2 className="animate-spin" /> : children;

export function NewSupplyListForm({
  accountId,
  sites,
  label,
}: {
  accountId: string;
  sites: { id: string; name: string }[];
  label: string;
}): React.JSX.Element {
  const [state, action, pending] = useActionState(createSupplyListAction, undefined);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="accountId" value={accountId} />
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span>List name</span>
          <input name="name" required maxLength={80} className={`${FIELD} w-56 max-w-full`} />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span>Site</span>
          <select name="siteId" required className={`${FIELD} max-w-full`}>
            {sites.map((site) => (
              <option key={site.id} value={site.id}>
                {site.name}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" variant="outline" disabled={pending}>
          <Spinner on={pending}>
            <Plus />
          </Spinner>
          Start a supply list
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <Feedback state={state} />
    </form>
  );
}

export function AddListLineForm({
  listId,
  variantId,
  sku,
}: {
  listId: string;
  variantId: string;
  sku: string;
}): React.JSX.Element {
  const [state, action, pending] = useActionState(addSupplyListLineAction, undefined);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="listId" value={listId} />
      <input type="hidden" name="variantId" value={variantId} />
      <label className="flex items-center gap-2 text-sm">
        <span className="sr-only">Usual quantity for {sku}</span>
        <input
          name="defaultQty"
          type="number"
          min={1}
          max={9999}
          defaultValue={1}
          required
          className={NUMBER}
        />
      </label>
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        <Spinner on={pending}>
          <Plus />
        </Spinner>
        Add
      </Button>
      <Feedback state={state} />
    </form>
  );
}

export function ListLineForm({
  lineId,
  sku,
  defaultQty,
}: {
  lineId: string;
  sku: string;
  defaultQty: number;
}): React.JSX.Element {
  const [state, action, pending] = useActionState(updateSupplyListLineAction, undefined);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="lineId" value={lineId} />
      <label className="flex items-center gap-2 text-sm">
        <span className="sr-only">Usual quantity for {sku}</span>
        <input
          name="defaultQty"
          type="number"
          min={1}
          max={9999}
          defaultValue={defaultQty}
          required
          className={NUMBER}
        />
      </label>
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        <Spinner on={pending}>
          <Check />
        </Spinner>
        Save
      </Button>
      <Button
        type="submit"
        name="intent"
        value="remove"
        size="sm"
        variant="ghost"
        disabled={pending}
        aria-label={`Remove ${sku} from the list`}
      >
        <Trash2 />
      </Button>
      <Feedback state={state} />
    </form>
  );
}

export function StartDraftForm({ listId }: { listId: string }): React.JSX.Element {
  const [state, action, pending] = useActionState(createDraftAction, undefined);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="listId" value={listId} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" name="kind" value="order" disabled={pending}>
          <Spinner on={pending}>
            <ClipboardCheck />
          </Spinner>
          Start a reorder draft
        </Button>
        <Button type="submit" name="kind" value="quote" variant="outline" disabled={pending}>
          Start a quote request
        </Button>
      </div>
      <Feedback state={state} />
    </form>
  );
}

export function DraftLineForm({
  lineId,
  sku,
  requestedQty,
  cabinetCount,
}: {
  lineId: string;
  sku: string;
  requestedQty: number;
  cabinetCount: number | null;
}): React.JSX.Element {
  const [state, action, pending] = useActionState(updateDraftLineAction, undefined);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="lineId" value={lineId} />
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        <span>Quantity</span>
        <input
          name="requestedQty"
          type="number"
          min={1}
          max={9999}
          defaultValue={requestedQty}
          required
          aria-label={`Quantity of ${sku}`}
          className={`${NUMBER} text-foreground`}
        />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        <span>On the shelf</span>
        <input
          name="cabinetCount"
          type="number"
          min={0}
          max={99999}
          defaultValue={cabinetCount ?? ""}
          aria-label={`Count of ${sku} on the shelf, if counted`}
          className={`${NUMBER} text-foreground`}
        />
      </label>
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        <Spinner on={pending}>
          <Check />
        </Spinner>
        Save
      </Button>
      <Button
        type="submit"
        name="intent"
        value="remove"
        size="sm"
        variant="ghost"
        disabled={pending}
        aria-label={`Remove ${sku} from the draft`}
      >
        <Trash2 />
      </Button>
      <Feedback state={state} />
    </form>
  );
}

export function DraftNotesForm({
  draftId,
  notes,
  label,
  maxLength,
}: {
  draftId: string;
  notes: string | null;
  label: string;
  maxLength: number;
}): React.JSX.Element {
  const [state, action, pending] = useActionState(setDraftNotesAction, undefined);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="draftId" value={draftId} />
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Notes for the reviewer</span>
        <span className="text-xs text-muted-foreground">{label}</span>
        <textarea
          name="notes"
          rows={3}
          maxLength={maxLength}
          defaultValue={notes ?? ""}
          className="w-full rounded-md border border-input bg-background p-2 text-sm"
        />
      </label>
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        <Spinner on={pending}>
          <Check />
        </Spinner>
        Save notes
      </Button>
      <Feedback state={state} />
    </form>
  );
}

export function SubmitDraftForm({
  draftId,
  canSubmit,
  blocked,
}: {
  draftId: string;
  canSubmit: boolean;
  blocked: boolean;
}): React.JSX.Element {
  const [submitState, submit, submitting] = useActionState(submitDraftAction, undefined);
  const [cancelState, cancel, cancelling] = useActionState(cancelDraftAction, undefined);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {canSubmit ? (
          <form action={submit}>
            <input type="hidden" name="draftId" value={draftId} />
            <Button type="submit" disabled={submitting || blocked}>
              <Spinner on={submitting}>
                <Send />
              </Spinner>
              Submit for review
            </Button>
          </form>
        ) : null}
        <form action={cancel}>
          <input type="hidden" name="draftId" value={draftId} />
          <Button type="submit" variant="ghost" disabled={cancelling}>
            <Spinner on={cancelling}>
              <X />
            </Spinner>
            Cancel this draft
          </Button>
        </form>
      </div>
      <Feedback state={submitState} />
      <Feedback state={cancelState} />
    </div>
  );
}

export function ReviewDraftForm({
  draftId,
  approvalId,
  label,
}: {
  draftId: string;
  approvalId: string;
  label: string;
}): React.JSX.Element {
  const [state, action, pending] = useActionState(decideDraftAction, undefined);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="draftId" value={draftId} />
      <input type="hidden" name="approvalId" value={approvalId} />
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Review note</span>
        <span className="text-xs text-muted-foreground">
          Needed when returning the draft: say what should change. The clinic sees it. {label}
        </span>
        <textarea
          name="decisionNotes"
          rows={3}
          maxLength={500}
          className="w-full rounded-md border border-input bg-background p-2 text-sm"
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" name="intent" value="approve" disabled={pending}>
          <Spinner on={pending}>
            <Check />
          </Spinner>
          Approve the draft
        </Button>
        <Button type="submit" name="intent" value="return" variant="outline" disabled={pending}>
          <Undo2 />
          Return to the clinic
        </Button>
      </div>
      <Feedback state={state} />
    </form>
  );
}

export function WithdrawDraftForm({
  draftId,
  approvalId,
}: {
  draftId: string;
  approvalId: string;
}): React.JSX.Element {
  const [state, action, pending] = useActionState(decideDraftAction, undefined);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="draftId" value={draftId} />
      <input type="hidden" name="approvalId" value={approvalId} />
      <Button type="submit" name="intent" value="withdraw" variant="outline" disabled={pending}>
        <Spinner on={pending}>
          <Undo2 />
        </Spinner>
        Take the submission back
      </Button>
      <Feedback state={state} />
    </form>
  );
}
