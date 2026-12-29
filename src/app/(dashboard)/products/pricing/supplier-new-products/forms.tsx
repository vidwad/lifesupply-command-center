"use client";

import { useActionState } from "react";
import { ClipboardCheck, FolderInput, Loader2, PackagePlus } from "lucide-react";

import { Button } from "@/components/ui/button";

import {
  createSupplierProductsBatchAction,
  fileSupplierProductsBatchAction,
  requestSupplierProductCreateApprovalAction,
  type SupplierCreateActionState,
} from "./actions";

function Feedback({ state }: { state: SupplierCreateActionState }): React.JSX.Element | null {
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

export function FileBatchForm({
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
  const [state, action, pending] = useActionState(fileSupplierProductsBatchAction, undefined);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="updateId" value={updateId} />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label htmlFor="file-size">Products in this batch</label>
        <select
          id="file-size"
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
        <span>
          I understand this sets the category of products on {storeName} that have none, and changes
          nothing else of them.
        </span>
      </label>
      <Button type="submit" disabled={pending || disabled}>
        {pending ? <Loader2 className="animate-spin" /> : <FolderInput />}
        File the next batch on {storeName}
      </Button>
      <Feedback state={state} />
    </form>
  );
}

export function CreateBatchForm({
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
  const [state, action, pending] = useActionState(createSupplierProductsBatchAction, undefined);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="updateId" value={updateId} />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label htmlFor="create-size">Products in this batch</label>
        <select
          id="create-size"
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
        A product takes a little over half a second, so 500 take about five minutes. Closing this
        page does not stop a batch; to stop one, cancel the update or turn the create switch off.
      </p>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="confirm" className="mt-1" />
        <span>
          I understand this creates products on {storeName}, hidden and not purchasable, and that
          this page cannot remove them.
        </span>
      </label>
      <Button type="submit" disabled={pending || disabled}>
        {pending ? <Loader2 className="animate-spin" /> : <PackagePlus />}
        Create the next batch on {storeName}
      </Button>
      <Feedback state={state} />
    </form>
  );
}

export function RequestCreateApprovalForm({
  updateId,
  disabled,
}: {
  updateId: string;
  disabled: boolean;
}): React.JSX.Element {
  const [state, action, pending] = useActionState(
    requestSupplierProductCreateApprovalAction,
    undefined,
  );
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="updateId" value={updateId} />
      <Button type="submit" variant="outline" disabled={pending || disabled}>
        {pending ? <Loader2 className="animate-spin" /> : <ClipboardCheck />}
        Ask for approval to create these products
      </Button>
      <Feedback state={state} />
    </form>
  );
}
