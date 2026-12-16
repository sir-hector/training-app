"use client";

import { useActionState, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown, Save } from "lucide-react";
import { saveWorkoutFeedback, type SaveFeedbackState } from "@/app/app/actions";
import type { Workout } from "@/db/schema";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  EFFORT_VALUES,
  FEEDBACK_FIELDS,
  FEEDBACK_LIMITS,
  formatDistanceKm,
  formatKm,
  hasFeedback,
  type WorkoutFeedback,
} from "@/lib/workout-feedback";
import { cn } from "@/lib/utils";

const initial: SaveFeedbackState = { status: "idle" };

/** "Effort 7 · 45 min · 10 km · Pain: left knee" — the collapsed one-liner. */
export function summarizeFeedback(f: WorkoutFeedback): string | null {
  const parts: string[] = [];
  if (f.effort !== null) parts.push(`Effort ${f.effort}`);
  if (f.actualDurationMin !== null) parts.push(`${f.actualDurationMin} min`);
  if (f.actualDistanceM !== null) parts.push(formatDistanceKm(f.actualDistanceM));
  if (f.pain) parts.push(f.painLocation ? `Pain: ${f.painLocation}` : "Pain");
  if (parts.length === 0 && f.feedbackNote) parts.push("Note");
  return parts.length ? parts.join(" · ") : null;
}

type Props = {
  workout: Workout;
  /** Start expanded (e.g. right after marking the workout done). */
  defaultOpen?: boolean;
  /** Freeze every control while the surrounding form is busy. */
  disabled?: boolean;
  /** Show the feedback without any way to change it (a trainer's view). */
  readOnly?: boolean;
};

/**
 * "How did it go?": workout feedback on a done workout. Lives *inside* the
 * workout dialog's form (nested forms are invalid HTML), so its Save button
 * submits that form with its own `formAction`; `updateWorkout` ignores these
 * fields and this action ignores the workout's. Saving keeps the dialog open.
 */
export function WorkoutFeedbackSection({
  workout,
  defaultOpen = false,
  disabled = false,
  readOnly = false,
}: Props) {
  const [open, setOpen] = useState(defaultOpen || readOnly);
  const [effort, setEffort] = useState<number | null>(workout.effort);
  const [pain, setPain] = useState(workout.pain);
  // Controlled, so the saved row flowing back in doesn't reset the inputs.
  const [duration, setDuration] = useState(
    workout.actualDurationMin === null ? "" : String(workout.actualDurationMin),
  );
  const [distance, setDistance] = useState(
    workout.actualDistanceM === null ? "" : formatKm(workout.actualDistanceM),
  );
  const [painLocation, setPainLocation] = useState(workout.painLocation ?? "");
  const [note, setNote] = useState(workout.feedbackNote ?? "");
  const [state, formAction, pending] = useActionState(saveWorkoutFeedback, initial);
  const saveRef = useRef<HTMLButtonElement>(null);
  const summary = summarizeFeedback(workout);
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const frozen = disabled || pending;

  // Enter in a text field would submit the form's *default* action (save the
  // workout and close). Route it to our own Save button instead.
  const submitOnEnter = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Enter" || e.target instanceof HTMLTextAreaElement) return;
    if (!(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    saveRef.current?.click();
  };

  if (readOnly) {
    return (
      <section
        data-slot="workout-feedback"
        aria-labelledby="workout-feedback-title"
        className="flex flex-col gap-1.5"
      >
        <h3 id="workout-feedback-title" className="text-sm font-medium">
          How did it go?
        </h3>
        {hasFeedback(workout) ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-sm">
            <dt className="text-muted-foreground">Effort</dt>
            <dd>{workout.effort === null ? "–" : `${workout.effort} / 10`}</dd>
            <dt className="text-muted-foreground">Duration</dt>
            <dd>{workout.actualDurationMin === null ? "–" : `${workout.actualDurationMin} min`}</dd>
            <dt className="text-muted-foreground">Distance</dt>
            <dd>
              {workout.actualDistanceM === null ? "–" : formatDistanceKm(workout.actualDistanceM)}
            </dd>
            <dt className="text-muted-foreground">Pain</dt>
            <dd className={cn(workout.pain && "text-destructive")}>
              {workout.pain ? (workout.painLocation ?? "Yes") : "No"}
            </dd>
            {workout.feedbackNote && (
              <>
                <dt className="text-muted-foreground">Note</dt>
                <dd className="whitespace-pre-wrap">{workout.feedbackNote}</dd>
              </>
            )}
          </dl>
        ) : (
          <p className="text-muted-foreground text-sm">No feedback recorded.</p>
        )}
      </section>
    );
  }

  return (
    <section
      data-slot="workout-feedback"
      aria-labelledby="workout-feedback-title"
      aria-busy={pending || undefined}
      className="rounded-lg border"
      onKeyDown={submitOnEnter}
    >
      <h3 id="workout-feedback-title" className="text-sm font-medium">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="workout-feedback-body"
          onClick={() => setOpen((o) => !o)}
          className="hover:bg-muted/60 focus-visible:ring-ring/50 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left outline-none focus-visible:ring-3"
        >
          <span className="flex-1">How did it go?</span>
          {!open && summary && (
            <span className="text-muted-foreground truncate text-xs font-normal">{summary}</span>
          )}
          <ChevronDown
            className={cn("size-4 shrink-0 transition-transform", open && "rotate-180")}
            aria-hidden
          />
        </button>
      </h3>

      {open && (
        <div id="workout-feedback-body" className="flex flex-col gap-4 px-3 pt-1 pb-3">
          <div
            role="radiogroup"
            aria-labelledby="workout-effort-label"
            aria-describedby="workout-effort-hint"
            className="flex flex-col gap-1.5"
          >
            <div className="flex items-baseline justify-between">
              <span id="workout-effort-label" className="text-sm font-medium">
                Effort
              </span>
              <span id="workout-effort-hint" className="text-muted-foreground text-xs">
                {effort === null ? "How hard did it feel?" : `${effort} of 10`}
              </span>
            </div>
            <input
              type="hidden"
              name={FEEDBACK_FIELDS.effort}
              value={effort === null ? "" : String(effort)}
            />
            <div className="grid grid-cols-10 gap-1">
              {EFFORT_VALUES.map((n) => {
                const selected = effort === n;
                return (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    // Tapping the selected value again clears it.
                    onClick={() => setEffort(selected ? null : n)}
                    disabled={frozen}
                    className={cn(
                      "focus-visible:ring-ring/50 h-8 min-w-0 rounded-md border text-sm font-medium tabular-nums transition-colors outline-none focus-visible:ring-3 disabled:opacity-50",
                      selected
                        ? "bg-brand text-brand-foreground border-brand"
                        : "bg-background hover:bg-muted dark:bg-input/30",
                    )}
                  >
                    {n}
                  </button>
                );
              })}
            </div>
            <div className="text-muted-foreground flex justify-between text-xs" aria-hidden>
              <span>easy</span>
              <span>max</span>
            </div>
            {errors?.effort && <FieldError>{errors.effort}</FieldError>}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field data-invalid={errors?.actualDurationMin ? true : undefined}>
              <FieldLabel htmlFor="workout-duration">Duration (min)</FieldLabel>
              <Input
                id="workout-duration"
                name={FEEDBACK_FIELDS.actualDurationMin}
                type="number"
                inputMode="numeric"
                // No min/max: the browser's own bubble would block the submit;
                // the server reports the range as an inline field error instead.
                step={1}
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
                placeholder="e.g. 45"
                aria-invalid={!!errors?.actualDurationMin}
                disabled={frozen}
              />
              {errors?.actualDurationMin && <FieldError>{errors.actualDurationMin}</FieldError>}
            </Field>
            <Field data-invalid={errors?.actualDistanceM ? true : undefined}>
              <FieldLabel htmlFor="workout-distance">Distance (km)</FieldLabel>
              <Input
                id="workout-distance"
                name={FEEDBACK_FIELDS.actualDistanceKm}
                // Text, not number: "10,5" is how half of Europe types it.
                type="text"
                inputMode="decimal"
                value={distance}
                onChange={(e) => setDistance(e.target.value)}
                placeholder="e.g. 10.5"
                aria-invalid={!!errors?.actualDistanceM}
                disabled={frozen}
              />
              {errors?.actualDistanceM && <FieldError>{errors.actualDistanceM}</FieldError>}
            </Field>
          </div>

          <div className="flex flex-col gap-2">
            <label className="flex items-center justify-between gap-3 text-sm font-medium">
              <span id="workout-pain-label">Pain or injury</span>
              <Switch
                aria-labelledby="workout-pain-label"
                name={FEEDBACK_FIELDS.pain}
                value="true"
                checked={pain}
                onCheckedChange={setPain}
                disabled={frozen}
              />
            </label>
            {pain && (
              <Field data-invalid={errors?.painLocation ? true : undefined}>
                <FieldLabel htmlFor="workout-pain-location">Where?</FieldLabel>
                <Input
                  id="workout-pain-location"
                  name={FEEDBACK_FIELDS.painLocation}
                  value={painLocation}
                  onChange={(e) => setPainLocation(e.target.value)}
                  placeholder="e.g. left knee"
                  maxLength={FEEDBACK_LIMITS.painLocation.max}
                  aria-invalid={!!errors?.painLocation}
                  disabled={frozen}
                />
                {errors?.painLocation && <FieldError>{errors.painLocation}</FieldError>}
              </Field>
            )}
          </div>

          <Field data-invalid={errors?.feedbackNote ? true : undefined}>
            <FieldLabel htmlFor="workout-feedback-note">Feedback note</FieldLabel>
            <Textarea
              id="workout-feedback-note"
              name={FEEDBACK_FIELDS.feedbackNote}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Anything worth remembering?"
              maxLength={FEEDBACK_LIMITS.note.max}
              aria-invalid={!!errors?.feedbackNote}
              disabled={frozen}
              className="min-h-12"
            />
            {errors?.feedbackNote && <FieldError>{errors.feedbackNote}</FieldError>}
          </Field>

          <div className="flex items-center justify-between gap-3">
            <p role="status" className="text-muted-foreground text-sm">
              {state.status === "success" && !pending && "Saved"}
              {state.status === "error" && !errors && (
                <span className="text-destructive">{state.message}</span>
              )}
              {state.status === "error" && errors && (
                <span className="text-destructive">{state.message}</span>
              )}
            </p>
            <Button
              ref={saveRef}
              type="submit"
              size="sm"
              variant="outline"
              formAction={formAction}
              disabled={frozen}
            >
              <Save data-icon="inline-start" />
              {pending ? "Saving…" : "Save feedback"}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
