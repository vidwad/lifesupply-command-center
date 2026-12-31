"use client";

/**
 * Selection bar for the Product Studio list (2026-10-26): the project
 * checkboxes belong to this form through the `form` attribute, so the
 * server-rendered cards and rows need no client wrapper. Submitting opens
 * the summary PDF for the selected projects in a new tab; a plain GET, no
 * server action, nothing written.
 *
 * For a Super Admin the bar also offers "Run unattended" (2026-10-27): the
 * same selection, sent by a second submit button to the run form in the
 * Automation Center, where the criteria are set and the run is started.
 * This button too is a GET; nothing starts until that form is submitted.
 *
 * "Delete selected" (product owner, 2026-12-29) deletes the ticked projects
 * the way the Delete on each card does: a second press confirms, naming how
 * many go. It is the one control here that writes, through a server action;
 * a project that cannot be deleted is named with the reason.
 */
import { useEffect, useState, useTransition } from "react";
import { Bot, FileText, Loader2, Trash2, X } from "lucide-react";

import { Button } from "@/components/ui/button";

import { deleteProjectsAction, type DeleteProjectsResult } from "./actions";

export const STUDIO_REPORT_FORM_ID = "studio-report";

export function ReportBar({
  total,
  canAutopilot = false,
}: {
  total: number;
  canAutopilot?: boolean;
}): React.JSX.Element {
  const [count, setCount] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [outcome, setOutcome] = useState<DeleteProjectsResult | null>(null);
  const [deleting, startDelete] = useTransition();

  const boxes = () =>
    Array.from(
      document.querySelectorAll<HTMLInputElement>(
        `input[type="checkbox"][form="${STUDIO_REPORT_FORM_ID}"]`,
      ),
    );

  useEffect(() => {
    const recount = () => {
      setCount(boxes().filter((box) => box.checked).length);
      // A changed selection is a new question: ask for the confirmation again.
      setConfirming(false);
    };
    recount();
    document.addEventListener("change", recount);
    return () => document.removeEventListener("change", recount);
    // Counted again when the list is re-read after a deletion.
  }, [total, deleting]);

  const deleteSelected = () => {
    const ids = boxes()
      .filter((box) => box.checked)
      .map((box) => box.value);
    setConfirming(false);
    startDelete(async () => {
      try {
        setOutcome(await deleteProjectsAction(ids));
      } catch {
        setOutcome({
          error:
            "The deletion stopped on an unexpected error. Some projects may already be deleted; the list shows what is left.",
        });
      }
    });
  };

  const setAll = (checked: boolean) => {
    for (const box of boxes()) box.checked = checked;
    setCount(checked ? boxes().length : 0);
    setConfirming(false);
  };

  return (
    <form
      id={STUDIO_REPORT_FORM_ID}
      method="GET"
      action="/api/product-studio/report"
      target="_blank"
      className="flex flex-wrap items-center gap-3 rounded-md border bg-card p-3"
    >
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          className="h-4 w-4 accent-primary"
          checked={total > 0 && count === total}
          onChange={(event) => setAll(event.target.checked)}
          aria-label="Select all projects shown"
        />
        Select all shown
      </label>
      <Button type="submit" size="sm" variant="outline" disabled={count === 0}>
        <FileText />
        {count === 0 ? "Summary report (PDF)" : `Summary report for ${count} selected (PDF)`}
      </Button>
      {canAutopilot ? (
        <Button
          type="submit"
          size="sm"
          variant="outline"
          disabled={count === 0}
          formAction="/automation/product-studio/new"
          formTarget="_self"
          title="Set the criteria, then the worker researches, generates and reviews each selected project with no further input. Admin and Super Admin only."
        >
          <Bot />
          {count === 0 ? "Run unattended" : `Run ${count} selected unattended`}
        </Button>
      ) : null}
      {confirming ? (
        <span className="flex flex-wrap items-center gap-2" role="group" aria-live="polite">
          <span className="text-xs text-muted-foreground">
            Delete {count} project{count === 1 ? "" : "s"} and their images? This cannot be undone.
          </span>
          <Button
            type="button"
            size="sm"
            variant="destructive"
            onClick={deleteSelected}
            aria-label={`Confirm deleting ${count} project${count === 1 ? "" : "s"}`}
            autoFocus
          >
            <Trash2 className="h-3.5 w-3.5" />
            Confirm
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(false)}>
            <X className="h-3.5 w-3.5" />
            Cancel
          </Button>
        </span>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={count === 0 || deleting}
          onClick={() => {
            setOutcome(null);
            setConfirming(true);
          }}
        >
          {deleting ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Trash2 className="h-3.5 w-3.5" />
          )}
          {deleting ? "Deleting" : count === 0 ? "Delete selected" : `Delete ${count} selected`}
        </Button>
      )}
      {outcome ? (
        <div
          role={outcome.error || outcome.refused?.length ? "alert" : "status"}
          className="w-full text-xs"
        >
          {outcome.error ? (
            <p className="text-destructive">{outcome.error}</p>
          ) : (
            <>
              <p className="text-muted-foreground">
                {outcome.deleted ?? 0} project{outcome.deleted === 1 ? "" : "s"} deleted.
              </p>
              {outcome.refused?.length ? (
                <ul className="mt-1 space-y-0.5 text-destructive">
                  {outcome.refused.map((row, index) => (
                    <li key={index}>
                      Not deleted: {row.title}. {row.reason}
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          )}
        </div>
      ) : null}
      <span className="text-xs text-muted-foreground">
        {canAutopilot
          ? "The report is one page per project. An unattended run opens a form for the criteria first; nothing starts from this page."
          : "One page per project: identity, listing copy, market range, compositions with review and publishing status, warnings and sources. Up to fifty projects."}
      </span>
    </form>
  );
}
