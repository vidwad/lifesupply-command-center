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

import { BULK_FORM_ID } from "./bulk-form";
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

      <fieldset className="space-y-3 rounded-md border p-3">
        <legend className="px-1 text-sm font-medium">Supplier marker and full catalogue</legend>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="fullCatalogue" className="mt-1 h-4 w-4" />
          <span>
            This sheet is the supplier&apos;s whole catalogue. Products on it that a store does not
            list are raised as new products, and the supplier&apos;s listings that are no longer on
            it are raised for you to archive or keep.
          </span>
        </label>
        <div className="space-y-1.5">
          <Label htmlFor="supplierMarkers">Supplier marker on the listings</Label>
          <Input
            id="supplierMarkers"
            name="supplierMarkers"
            placeholder="e.g. BBM, BB"
            autoComplete="off"
          />
          <p className="text-xs text-muted-foreground">
            The start of the Bin Picking Number that marks this supplier&apos;s listings in the
            store, such as BBM for BBM01 and BBM01-No Image. Separate several with commas. Leave it
            empty when Best Buy Medical is chosen above: BBM, BB and Best Buy are used. A listing
            marked for another supplier, or not marked at all, is never raised as missing. With a
            marker, a listing on the sheet that the store marks for another supplier is held for you
            to decide, whether or not the full-catalogue box is ticked.
          </p>
        </div>
      </fieldset>

      <details className="rounded-md border p-3 text-sm">
        <summary className="cursor-pointer font-medium">If the columns are not found</summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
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
          <div className="space-y-1.5">
            <Label htmlFor="heavyFeeColumn">Heavy-item fee column heading</Label>
            <Input
              id="heavyFeeColumn"
              name="heavyFeeColumn"
              placeholder="e.g. HEAVYFEE"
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
  kind,
  late,
  variant = "outline",
}: {
  updateId: string;
  decision: "include" | "exclude" | "restore";
  label: string;
  itemId?: string;
  reason?: string;
  kind?: string;
  /** Set on an approved update, where only undecided lines can be decided. */
  late?: boolean;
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
      {kind ? <input type="hidden" name="kind" value={kind} /> : null}
      {late ? <input type="hidden" name="late" value="1" /> : null}
      <Button type="submit" size="sm" variant={variant} disabled={pending}>
        {pending ? <Loader2 className="animate-spin" /> : <Icon />}
        {label}
      </Button>
      <Feedback state={state} />
    </form>
  );
}

/**
 * Applies one decision to every ticked line on the page. The tick boxes live
 * in the table and are tied to this form by its id, so the table itself stays
 * server-rendered.
 */
export function BulkDecisionBar({
  updateId,
  labels,
  lateKind,
}: {
  updateId: string;
  labels: { include: string; exclude: string; restore: string };
  /** Set on an approved update: the kind of line still open to a decision. */
  lateKind?: string;
}): React.JSX.Element {
  const [state, action, pending] = useActionState(decideSupplierPriceUpdateItemsAction, undefined);
  const tickAll = (checked: boolean) => {
    for (const box of document.querySelectorAll<HTMLInputElement>(
      `input[type="checkbox"][form="${BULK_FORM_ID}"]`,
    )) {
      box.checked = checked;
    }
  };
  return (
    <form
      id={BULK_FORM_ID}
      action={action}
      className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 p-2"
    >
      <input type="hidden" name="updateId" value={updateId} />
      {lateKind ? (
        <>
          <input type="hidden" name="late" value="1" />
          <input type="hidden" name="kind" value={lateKind} />
        </>
      ) : null}
      <label className="mr-2 flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="h-4 w-4"
          aria-label="Tick every line on this page"
          onChange={(event) => tickAll(event.currentTarget.checked)}
        />
        Tick all on this page
      </label>
      <Button type="submit" name="decision" value="include" size="sm" disabled={pending}>
        {pending ? <Loader2 className="animate-spin" /> : <Check />}
        {labels.include}
      </Button>
      <Button
        type="submit"
        name="decision"
        value="exclude"
        size="sm"
        variant="outline"
        disabled={pending}
      >
        <X />
        {labels.exclude}
      </Button>
      {lateKind ? null : (
        <Button
          type="submit"
          name="decision"
          value="restore"
          size="sm"
          variant="ghost"
          disabled={pending}
        >
          <RotateCcw />
          {labels.restore}
        </Button>
      )}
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
