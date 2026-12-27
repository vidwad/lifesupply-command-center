"use client";

import { useActionState } from "react";
import { ClipboardCheck, Loader2, Send, Undo2 } from "lucide-react";

import { Button } from "@/components/ui/button";

import {
  requestSupplierPriceSendApprovalAction,
  rollbackSupplierPriceBatchAction,
  sendSupplierPriceBatchAction,
  type SupplierSendActionState,
} from "./actions";

function Feedback({ state }: { state: SupplierSendActionState }): React.JSX.Element | null {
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
        <label htmlFor={`${idPrefix}-size`}>Lines in this batch</label>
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
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="confirm" className="mt-1" />
        <span>{confirmLabel}</span>
      </label>
    </>
  );
}

export function SendBatchForm({
  updateId,
  sizes,
  storeName,
  disabled,
}: {
  updateId: string;
  sizes: readonly number[];
  storeName: string;
  disabled: boolean;
}): React.JSX.Element {
  const [state, action, pending] = useActionState(sendSupplierPriceBatchAction, undefined);
  return (
    <form action={action} className="space-y-3">
      <BatchFields
        updateId={updateId}
        sizes={sizes}
        idPrefix="send"
        confirmLabel={`I understand this changes live regular prices on ${storeName}.`}
      />
      <Button type="submit" disabled={pending || disabled}>
        {pending ? <Loader2 className="animate-spin" /> : <Send />}
        Send the next batch to {storeName}
      </Button>
      <Feedback state={state} />
    </form>
  );
}

export function RollbackBatchForm({
  updateId,
  sizes,
  storeName,
  disabled,
}: {
  updateId: string;
  sizes: readonly number[];
  storeName: string;
  disabled: boolean;
}): React.JSX.Element {
  const [state, action, pending] = useActionState(rollbackSupplierPriceBatchAction, undefined);
  return (
    <form action={action} className="space-y-3">
      <BatchFields
        updateId={updateId}
        sizes={sizes}
        idPrefix="rollback"
        confirmLabel={`I understand this changes live regular prices on ${storeName} back to what they were.`}
      />
      <Button type="submit" variant="outline" disabled={pending || disabled}>
        {pending ? <Loader2 className="animate-spin" /> : <Undo2 />}
        Put back the next batch
      </Button>
      <Feedback state={state} />
    </form>
  );
}

export function RequestApprovalForm({
  updateId,
  disabled,
}: {
  updateId: string;
  disabled: boolean;
}): React.JSX.Element {
  const [state, action, pending] = useActionState(
    requestSupplierPriceSendApprovalAction,
    undefined,
  );
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="updateId" value={updateId} />
      <Button type="submit" variant="outline" disabled={pending || disabled}>
        {pending ? <Loader2 className="animate-spin" /> : <ClipboardCheck />}
        Ask for approval to send
      </Button>
      <Feedback state={state} />
    </form>
  );
}
