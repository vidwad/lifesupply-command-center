import { ArrowDown, ArrowUp, Minus, type LucideIcon } from "lucide-react";

import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

type Props = {
  label: string;
  value: string;
  /** Sub-line shown directly under the value, e.g. "MTD" or "vs. April". */
  caption?: string;
  /** Decimal change vs prior period (e.g. 0.052 for +5.2%). */
  deltaPct?: number | null;
  /** Direction in which "up" is good. Defaults to "up_is_good". */
  deltaPolarity?: "up_is_good" | "down_is_good" | "neutral";
  icon?: LucideIcon;
  /** Tone overrides the value text colour, e.g. red for warnings. */
  tone?: "default" | "success" | "warning" | "destructive";
};

const TONE_CLASS: Record<NonNullable<Props["tone"]>, string> = {
  default: "text-foreground",
  success: "text-success",
  warning: "text-warning",
  destructive: "text-destructive",
};

export function KpiCard({
  label,
  value,
  caption,
  deltaPct,
  deltaPolarity = "up_is_good",
  icon: Icon,
  tone = "default",
}: Props) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-2.5 p-4">
        <div className="flex items-center gap-2.5">
          {Icon && (
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand">
              <Icon className="h-4 w-4" />
            </span>
          )}
          <span className="text-sm font-medium leading-tight text-foreground/80">{label}</span>
        </div>
        <div
          className={cn(
            "min-w-0 text-[1.35rem] font-bold leading-tight tracking-tight [overflow-wrap:anywhere]",
            TONE_CLASS[tone],
          )}
        >
          {value}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
          <DeltaBadge deltaPct={deltaPct} polarity={deltaPolarity} />
          {caption ? <span className="text-muted-foreground">{caption}</span> : null}
        </div>
      </CardContent>
    </Card>
  );
}

function DeltaBadge({
  deltaPct,
  polarity,
}: {
  deltaPct: Props["deltaPct"];
  polarity: NonNullable<Props["deltaPolarity"]>;
}) {
  if (deltaPct == null) return null;

  const pct = Math.abs(deltaPct) * 100;
  const isPositive = deltaPct > 0;
  const isZero = Math.abs(deltaPct) < 0.0005;

  let tone: "success" | "destructive" | "muted" = "muted";
  if (!isZero && polarity !== "neutral") {
    const goodDirectionUp = polarity === "up_is_good";
    const isGood = goodDirectionUp ? isPositive : !isPositive;
    tone = isGood ? "success" : "destructive";
  }

  const Icon = isZero ? Minus : isPositive ? ArrowUp : ArrowDown;
  const color =
    tone === "success"
      ? "text-success"
      : tone === "destructive"
        ? "text-destructive"
        : "text-muted-foreground";

  return (
    <span className={cn("inline-flex items-center gap-0.5 font-medium", color)}>
      <Icon className="h-3 w-3" />
      {pct.toFixed(1)}%
    </span>
  );
}
