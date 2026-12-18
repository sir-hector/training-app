"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { DraftStage } from "@/lib/ai";
import { decodeDraftEvents } from "@/lib/plan-drafts/stream";

type State =
  | { status: "idle" }
  | { status: "drafting"; stage: DraftStage | "starting" }
  | { status: "done" }
  | { status: "error"; message: string };

const STAGE_TEXT: Record<DraftStage | "starting", string> = {
  starting: "Sending your training profile…",
  drafting: "Drafting your plan…",
  retrying: "Fixing a few things in the draft…",
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Seconds since `drafting` turned true. */
function useElapsed(drafting: boolean): number {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!drafting) return;
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => {
      clearInterval(timer);
      setSeconds(0);
    };
  }, [drafting]);
  return seconds;
}

/**
 * Pick a length and draft. Streams the draft's progress from
 * `POST /app/api/plan-drafts`, then opens the new plan in the editor.
 */
export function DraftPlanForm({
  defaultWeeks,
  maxWeeks,
  remaining,
  perDay,
}: {
  defaultWeeks: number;
  maxWeeks: number;
  /** Drafts left today. */
  remaining: number;
  perDay: number;
}) {
  const router = useRouter();
  const [weeks, setWeeks] = useState(String(defaultWeeks));
  const [state, setState] = useState<State>({ status: "idle" });
  const drafting = state.status === "drafting" || state.status === "done";
  const elapsed = useElapsed(drafting);

  const weeksNumber = Number(weeks);
  const weeksError =
    Number.isInteger(weeksNumber) && weeksNumber >= 1 && weeksNumber <= maxWeeks
      ? null
      : `Pick 1–${maxWeeks} weeks`;

  async function draft(event: React.FormEvent) {
    event.preventDefault();
    if (weeksError || drafting) return;
    setState({ status: "drafting", stage: "starting" });
    try {
      const response = await fetch("/app/api/plan-drafts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ weeks: weeksNumber }),
      });
      if (!response.ok || !response.body) {
        const body = await response.json().catch(() => null);
        setState({ status: "error", message: body?.error ?? "Something went wrong. Try again." });
        return;
      }
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const decoded = decodeDraftEvents(buffer + value);
        buffer = decoded.rest;
        for (const e of decoded.events) {
          if (e.type === "stage") setState({ status: "drafting", stage: e.stage });
          if (e.type === "error") {
            setState({ status: "error", message: e.message });
            return;
          }
          if (e.type === "done") {
            setState({ status: "done" });
            router.push(`/app/plans/${e.planId}`);
            return;
          }
        }
      }
      setState({
        status: "error",
        message: "The connection dropped. If the draft finished, it's in your plans.",
      });
    } catch {
      setState({
        status: "error",
        message: "The connection dropped. If the draft finished, it's in your plans.",
      });
    }
  }

  const noneLeft = remaining <= 0;

  return (
    <form
      onSubmit={draft}
      aria-label="Draft a plan"
      className="bg-card flex flex-col gap-4 rounded-xl border p-4 sm:p-5"
    >
      <Field data-invalid={weeksError ? true : undefined} className="max-w-48">
        <FieldLabel htmlFor="draft-weeks">Weeks</FieldLabel>
        <Input
          id="draft-weeks"
          name="weeks"
          type="number"
          inputMode="numeric"
          min={1}
          max={maxWeeks}
          value={weeks}
          onChange={(e) => setWeeks(e.target.value)}
          disabled={drafting}
          aria-invalid={!!weeksError}
        />
        {weeksError ? (
          <FieldError>{weeksError}</FieldError>
        ) : (
          <FieldDescription>Up to {maxWeeks}.</FieldDescription>
        )}
      </Field>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-muted-foreground text-sm" data-testid="drafts-left">
          {noneLeft
            ? `You've used today's ${perDay} drafts. Try again tomorrow.`
            : `${plural(remaining, "draft")} left today.`}
        </p>
        <Button type="submit" disabled={drafting || noneLeft || !!weeksError}>
          {drafting ? (
            <Loader2 data-icon="inline-start" className="animate-spin" aria-hidden />
          ) : (
            <Sparkles data-icon="inline-start" aria-hidden />
          )}
          {drafting ? "Drafting…" : "Draft plan"}
        </Button>
      </div>

      <div role="status" aria-live="polite" className="text-sm empty:hidden">
        {state.status === "drafting" && (
          <p className="flex flex-col gap-0.5" data-testid="draft-progress">
            <span className="font-medium">{STAGE_TEXT[state.stage]}</span>
            <span className="text-muted-foreground">
              This can take a minute or two. {elapsed > 0 && `${elapsed} s`}
            </span>
          </p>
        )}
        {state.status === "done" && <p className="font-medium">Opening your draft…</p>}
      </div>
      {state.status === "error" && (
        <p role="alert" className="text-destructive text-sm">
          {state.message}{" "}
          {state.message.includes("your plans") && (
            <Link href="/app/plans" className="underline underline-offset-4">
              Open your plans
            </Link>
          )}
        </p>
      )}
    </form>
  );
}
