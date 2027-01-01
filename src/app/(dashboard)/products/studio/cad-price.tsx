import { formatCurrency } from "@/lib/format";
import { toCad, type UsdCadRate } from "@/server/services/fx/convert";

/**
 * A price in CAD, with the price as the seller listed it beneath when it was
 * converted (owner decision, 2026-12-31). A currency that is not converted
 * is shown as listed and says so.
 */
export function CadPrice({
  amount,
  currency,
  rate,
}: {
  amount: number;
  currency: string;
  rate: UsdCadRate | null;
}): React.JSX.Element {
  const cad = toCad(amount, currency, rate);
  if (!cad) {
    return (
      <span className="whitespace-nowrap text-right tabular-nums">
        {formatCurrency(amount, currency)}
        <span className="block text-[10px] text-muted-foreground">not converted to CAD</span>
      </span>
    );
  }
  return (
    <span className="whitespace-nowrap text-right tabular-nums">
      {formatCurrency(cad.cad, "CAD")}
      {cad.original ? (
        <span className="block text-[10px] text-muted-foreground">
          {formatCurrency(cad.original.amount, cad.original.currency)}
        </span>
      ) : null}
    </span>
  );
}
