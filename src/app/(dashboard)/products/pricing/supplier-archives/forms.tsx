"use client";

import { useActionState } from "react";
import { ClipboardCheck, EyeOff, Loader2, Undo2 } from "lucide-react";

import { Button } from "@/components/ui/button";

import {
  archiveSupplierListingsBatchAction,
  requestSupplierListingArchiveApprovalAction,
  restoreSupplierListingsBatchAction,
  type SupplierArchiveActionState,
} from "./actions";

function Feedback({ state }: { state: SupplierArchiveActionState }): React.JSX.Element | null {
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

function BatchFields({
  updateId,
  sizes,
  confirmLabel,
  idPrefix,
}: {
  updateId: string;
  sizes: readonly number[];
  confirmLabel: string;
  idPrefix: string;
}): React.JSX.Element {
  return (
    <>
      <input type="hidden" name="updateId" value={updateId} />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label htmlFor={`${idPrefix}-size`}>Listings in this batch</label>
        <select
          id={`${idPrefix}-size`}
          name="batchSize"
          defaultValue={String(sizes[0])}
          className="h-9 rounded-md border border-input bg-background px-2 text-sm"
        >
          {sizes.map((size) => (
            <option key={size} value={size}>
              {size}
            </option>
          ))}
        </select>
      </div>
      <p className="text-sm text-muted-foreground">
        A listing takes about a third of a second, so 500 take two to three minutes. Closing this
        page does not stop a batch. To stop one, cancel the update; do not turn the switch off,
        because putting listings back needs it.
      </p>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="confirm" className="mt-1" />
        <span>{confirmLabel}</span>
      </label>
    </>
  );
}

type BatchProps = {
  updateId: string;
  sizes: readonly number[];
  storeName: string;
  disabled: boolean;
};

export function ArchiveBatchForm({
  updateId,
  sizes,
  storeName,
  disabled,
}: BatchProps): React.JSX.Element {
  const [state, action, pending] = useActionState(archiveSupplierListingsBatchAction, undefined);
  return (
    <form action={action} className="space-y-3">
      <BatchFields
        updateId={updateId}
        sizes={sizes}
        idPrefix="archive"
        confirmLabel={`I understand this hides live listings on ${storeName} and stops them being bought.`}
      />
      <Button type="submit" disabled={pending || disabled}>
        {pending ? <Loader2 className="animate-spin" /> : <EyeOff />}
        Hide the next batch on {storeName}
      </Button>
      <Feedback state={state} />
    </form>
  );
}

export function RestoreBatchForm({
  updateId,
  sizes,
  storeName,
  disabled,
}: BatchProps): React.JSX.Element {
  const [state, action, pending] = useActionState(restoreSupplierListingsBatchAction, undefined);
  return (
    <form action={action} className="space-y-3">
      <BatchFields
        updateId={updateId}
        sizes={sizes}
        idPrefix="restore"
        confirmLabel={`I understand this puts hidden listings on ${storeName} back as they were.`}
      />
      <Button type="submit" variant="outline" disabled={pending || disabled}>
        {pending ? <Loader2 className="animate-spin" /> : <Undo2 />}
        Put the next batch back
      </Button>
      <Feedback state={state} />
    </form>
  );
}

export function RequestArchiveApprovalForm({
  updateId,
  disabled,
}: {
  updateId: string;
  disabled: boolean;
}): React.JSX.Element {
  const [state, action, pending] = useActionState(
    requestSupplierListingArchiveApprovalAction,
    undefined,
  );
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="updateId" value={updateId} />
      <Button type="submit" variant="outline" disabled={pending || disabled}>
        {pending ? <Loader2 className="animate-spin" /> : <ClipboardCheck />}
        Ask for approval to hide these listings
      </Button>
      <Feedback state={state} />
    </form>
  );
}
