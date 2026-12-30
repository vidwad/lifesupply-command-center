import { Bot, Clock } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/feedback/EmptyState";
import { CARD_SCROLL_BODY } from "@/components/data/card-scroll";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

import { RegenerateBriefingButton } from "./RegenerateBriefingButton";

type Props = {
  briefing: {
    output: string;
    createdAt: string;
    modelName: string;
    status: string;
  } | null;
  canRegenerate?: boolean;
  /** A briefing exists but carries product margins the reader may not see. */
  withheld?: boolean;
  /** Added to the card, so a page can size it (the dashboard pins it to its row). */
  className?: string;
};

export function AiBriefingPanel({
  briefing,
  canRegenerate = false,
  withheld = false,
  className,
}: Props) {
  if (!briefing) {
    return (
      <Card className={cn("flex h-full flex-col", className)}>
        <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Bot className="h-4 w-4" /> AI Daily Briefing
          </CardTitle>
          {canRegenerate && <RegenerateBriefingButton />}
        </CardHeader>
        <CardContent className="flex flex-1 items-center">
          <EmptyState
            icon={Bot}
            title={withheld ? "Briefing not shown" : "No AI briefings yet"}
            description={
              withheld
                ? "The latest briefing includes product margins, which need pricing access. A newly generated briefing leaves them out."
                : "Once an OpenAI API key is configured, click Regenerate to produce a fresh briefing from today's data."
            }
            className="w-full"
          />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className={cn("flex h-full flex-col", className)}>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Bot className="h-4 w-4" /> AI Daily Briefing
            </CardTitle>
            <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
              <Clock className="h-3 w-3" /> Generated {formatDateTime(briefing.createdAt)} •{" "}
              {briefing.modelName}
            </p>
          </div>
          <div className="flex flex-col items-end gap-2">
            <Badge variant={briefing.status === "approved" ? "success" : "secondary"}>
              {briefing.status}
            </Badge>
            {canRegenerate && <RegenerateBriefingButton />}
          </div>
        </div>
      </CardHeader>
      {/* The briefing is the long card of its row: its text scrolls here once
          the card has a height to fill. The scrolling box sits inside the
          card's padding, so the text stops short of the card's edge, and it
          is focusable, so the keyboard can scroll it. */}
      <CardContent className="flex min-h-0 flex-1 flex-col pt-0">
        <div
          className={cn("flex-1 lg:pr-2", CARD_SCROLL_BODY)}
          role="region"
          aria-label="AI daily briefing text"
          tabIndex={0}
          data-testid="ai-briefing-text"
        >
          <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-foreground">
            {briefing.output}
          </pre>
        </div>
      </CardContent>
    </Card>
  );
}
