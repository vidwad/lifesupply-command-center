"use client";

/**
 * Supplier price update forms: the upload, the per-line and per-reason
 * decisions, and approve / cancel. Each shows the action's own answer, so a
 * refusal is read where the button was pressed.
 */
import { useActionState } from "react";
import { Ban, Check, CheckCircle2, Loader2, RotateCcw, Upload, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import {
  approveSupplierPriceUpdateAction,
  cancelSupplierPriceUpdateAction,
  createSupplierPriceUpdateAction,
  decideSupplierPriceUpdateItemsAction,
  type SupplierUpdateActionState,
} from "./actions";

const selectClass =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm";

function Feedback({ state }: { state: SupplierUpdateActionState }): React.JSX.Element | null {
  if (state?.error) {
    return (
      <p role="alert" className="text-xs text-destructive">
        {state.error}
      </p>
    );
  }
  if (state?.ok) {
    return (
      <p role="status" className="text-xs text-muted-foreground">
        {state.ok}
      </p>
    );
  }
  return null;
}

type Option = { id: string; name: string };

export function SupplierPriceUpdateUploadForm({
  stores,
  suppliers,
  roundingOptions,
  defaultThreshold,
}: {
  stores: Option[];
  suppliers: Option[];
  roundingOptions: { value: string; label: string }[];
  defaultThreshold: number;
}): React.JSX.Element {
  const [state, action, pending] = useActionState(createSupplierPriceUpdateAction, undefined);

  return (
    <form action={action} className="space-y-6">
      <div className="space-y-1.5">
        <Label htmlFor="file">Supplier price sheet</Label>
        <Input id="file" name="file" type="file" accept=".xlsx,.csv,text/csv" required />
        <p className="text-xs text-muted-foreground">
          An Excel workbook (.xlsx, up to 1.5 MB) or a CSV (up to 5 MB). It needs one column with
          the SKU and one with your cost. Titles above the headings are fine.
        </p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="supplierId">Supplier</Label>
        <select id="supplierId" name="supplierId" className={selectClass} defaultValue="">
          <option value="">Not recorded</option>
          {suppliers.map((supplier) => (
            <option key={supplier.id} value={supplier.id}>
              {supplier.name}
            </option>
          ))}
        </select>
      </div>

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">Price as a multiple of cost, per store</legend>
        <p className="text-xs text-muted-foreground">
          Write 1.60 or 160% for a price of 160% of cost. Leave a store empty to leave it out. Each
          store gets its own draft to review.
        </p>
        {stores.map((store) => (
          <div key={store.id} className="grid gap-1.5 sm:grid-cols-[1fr_10rem] sm:items-center">
            <Label htmlFor={`multiplier-${store.id}`}>{store.name}</Label>
            <Input
              id={`multiplier-${store.id}`}
              name={`multiplier:${store.id}`}
              inputMode="decimal"
              placeholder="e.g. 1.60"
              autoComplete="off"
            />
          </div>
        ))}
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="rounding">Rounding</Label>
          <select id="rounding" name="rounding" className={selectClass} defaultValue="cent">
            {roundingOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="reviewThresholdPct">Hold for review above (% change)</Label>
          <Input
            id="reviewThresholdPct"
            name="reviewThresholdPct"
            inputMode="decimal"
            defaultValue={String(defaultThreshold)}
          />
        </div>
      </div>

      <details className="rounded-md border p-3 text-sm">
        <summary className="cursor-pointer font-medium">If the columns are not found</summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="sheetName">Worksheet name</Label>
            <Input id="sheetName" name="sheetName" placeholder="First sheet" autoComplete="off" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="skuColumn">SKU column heading</Label>
            <Input id="skuColumn" name="skuColumn" placeholder="e.g. Item #" autoComplete="off" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="costColumn">Cost column heading</Label>
            <Input
              id="costColumn"
              name="costColumn"
              placeholder="e.g. Dealer Price"
              autoComplete="off"
            />
          </div>
        </div>
      </details>

      <div className="space-y-2">
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : <Upload />}
          Build drafts for review
        </Button>
        <p className="text-xs text-muted-foreground">
          This stores a draft for each store. It does not change a price in any store.
        </p>
        <Feedback state={state} />
      </div>
    </form>
  );
}

const DECISION_ICON = { include: Check, exclude: X, restore: RotateCcw } as const;

/** One decision on one line, or on every line waiting under one reason. */
export function DecisionForm({
  updateId,
  decision,
  label,
  itemId,
  reason,
  variant = "outline",
}: {
  updateId: string;
  decision: "include" | "exclude" | "restore";
  label: string;
  itemId?: string;
  reason?: string;
  variant?: "outline" | "ghost" | "default";
}): React.JSX.Element {
  const [state, action, pending] = useActionState(decideSupplierPriceUpdateItemsAction, undefined);
  const Icon = DECISION_ICON[decision];
  return (
    <form action={action} className="inline-flex flex-col gap-1">
      <input type="hidden" name="updateId" value={updateId} />
      <input type="hidden" name="decision" value={decision} />
      {itemId ? <input type="hidden" name="itemId" value={itemId} /> : null}
      {reason ? <input type="hidden" name="reason" value={reason} /> : null}
      <Button type="submit" size="sm" variant={variant} disabled={pending}>
        {pending ? <Loader2 className="animate-spin" /> : <Icon />}
        {label}
      </Button>
      <Feedback state={state} />
    </form>
  );
}

export function ApproveForm({
  updateId,
  readyCount,
}: {
  updateId: string;
  readyCount: number;
}): React.JSX.Element {
  const [state, action, pending] = useActionState(approveSupplierPriceUpdateAction, undefined);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="updateId" value={updateId} />
      <Button type="submit" disabled={pending || readyCount === 0}>
        {pending ? <Loader2 className="animate-spin" /> : <CheckCircle2 />}
        Approve {readyCount.toLocaleString("en-CA")} ready line{readyCount === 1 ? "" : "s"}
      </Button>
      <Feedback state={state} />
    </form>
  );
}

export function CancelForm({ updateId }: { updateId: string }): React.JSX.Element {
  const [state, action, pending] = useActionState(cancelSupplierPriceUpdateAction, undefined);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="updateId" value={updateId} />
      <Button type="submit" variant="outline" disabled={pending}>
        {pending ? <Loader2 className="animate-spin" /> : <Ban />}
        Cancel this price update
      </Button>
      <Feedback state={state} />
    </form>
  );
}
