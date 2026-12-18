"use client";

import { useActionState, useState, useTransition } from "react";
import { format, parseISO } from "date-fns";
import { Check, CircleCheck, Plus, RotateCcw, Save, Trash2 } from "lucide-react";
import {
  createWorkout,
  deleteWorkout,
  setExerciseDone,
  setWorkoutDone,
  updateWorkout,
  type CreateWorkoutState,
} from "@/app/app/actions";
import type { Workout } from "@/db/schema";
import { PrBadge } from "@/components/workout-structure/pr-badge";
import { isAssigned } from "@/lib/calendar/assigned";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { useWorkoutFields, WorkoutFields } from "@/components/workout-form/workout-fields";
import { AddKindToggle } from "./add-kind-toggle";
import { useCalendar } from "./calendar-context";
import { RepeatWeeklyField } from "./repeat-weekly-field";
import { WorkoutCommentsSection } from "./workout-comments-section";
import { StravaSuggestionsSection } from "./strava-suggestions-section";
import { WorkoutFeedbackSection } from "./workout-feedback-section";
import {
  exerciseProgress,
  summarizeSets,
  withDraftExerciseDone,
  withExerciseDone,
  workoutStructureSchema,
} from "@/lib/workout-structure";
import { cn } from "@/lib/utils";
import { WORKOUT_TYPE_META, type WorkoutType } from "@/lib/workout-types";

const initial: CreateWorkoutState = { status: "idle" };

/** The structure the card should show while the save is in flight. */
function optimisticStructure(raw: FormDataEntryValue | null, fallback: Workout["structure"]) {
  if (typeof raw !== "string") return fallback;
  try {
    const value: unknown = JSON.parse(raw);
    if (value === null) return null;
    const parsed = workoutStructureSchema.safeParse(value);
    return parsed.success ? parsed.data : fallback;
  } catch {
    return fallback;
  }
}

export type OptimisticChange =
  { kind: "update"; workout: Workout } | { kind: "delete"; id: string };

type Props = {
  /** "YYYY-MM-DD" of the cell that opened the dialog (create mode). */
  dateIso: string;
  /** Present in edit mode. */
  workout?: Workout;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called inside a transition so the cell can reflect the change at once. */
  onOptimistic: (change: OptimisticChange) => void;
  /** Add mode on the owner's calendar: switch the dialog to "Add event". */
  onAddEvent?: () => void;
};

/**
 * Add or edit a workout. The parent remounts this per opening (via `key`),
 * so form state never leaks between openings.
 */
export function WorkoutDialog({
  dateIso,
  workout,
  open,
  onOpenChange,
  onOptimistic,
  onAddEvent,
}: Props) {
  const calendar = useCalendar();
  const editing = workout !== undefined;
  // A trainer may change only the workouts they added; the server enforces
  // the same rule in the query, this just hides controls that would fail.
  const trainer = calendar.access === "trainer";
  const readOnly = trainer && editing && workout.createdBy !== calendar.viewerId;
  const from =
    workout && isAssigned(workout)
      ? (calendar.creators[workout.createdBy as string] ?? "your trainer")
      : null;
  const fields = useWorkoutFields(
    workout ? { type: workout.type, structure: workout.structure } : undefined,
  );
  // The date as the form has it, for "Repeat weekly" (edit mode can change it).
  const [date, setDate] = useState(workout?.date ?? dateIso);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, startDelete] = useTransition();
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [state, formAction, pending] = useActionState(
    async (prev: CreateWorkoutState, formData: FormData) => {
      if (workout) {
        onOptimistic({
          kind: "update",
          workout: {
            ...workout,
            date: String(formData.get("date") ?? workout.date),
            type: (formData.get("type") as WorkoutType) ?? workout.type,
            notes: String(formData.get("notes") ?? "").trim() || null,
            structure: optimisticStructure(formData.get("structure"), workout.structure),
          },
        });
      }
      const result = await (workout ? updateWorkout : createWorkout)(prev, formData);
      if (result.status === "success") onOpenChange(false);
      return result;
    },
    initial,
  );

  const confirmDelete = () => {
    if (!workout) return;
    setDeleteError(null);
    startDelete(async () => {
      onOptimistic({ kind: "delete", id: workout.id });
      const result = await deleteWorkout(workout.id, calendar.ownerId);
      if (result.ok) {
        setConfirmOpen(false);
        onOpenChange(false);
      } else {
        setDeleteError(result.message);
      }
    });
  };

  // Mark done / not done straight from the dialog: the obvious place on every
  // device, since the card's own toggle is small (and hover-only on desktop).
  // Marking done keeps the dialog open with "How did it go?" expanded, so
  // feedback is one more tap away; un-marking closes it as before.
  const [toggling, startToggle] = useTransition();
  const [toggleError, setToggleError] = useState<string | null>(null);
  const [justMarkedDone, setJustMarkedDone] = useState(false);
  // Bumped by "Use this", so the feedback section remounts with the values
  // Strava filled in (it keeps its own input state while mounted).
  const [stravaUses, setStravaUses] = useState(0);
  // The owner's matching Strava activities; the context is empty elsewhere.
  const stravaMatches =
    workout && calendar.access === "owner" ? (calendar.strava.byWorkout[workout.id] ?? []) : [];
  const toggleDone = () => {
    if (!workout) return;
    const next = !workout.done;
    setToggleError(null);
    startToggle(async () => {
      onOptimistic({
        kind: "update",
        workout: { ...workout, done: next, completedAt: next ? new Date() : null },
      });
      const result = await setWorkoutDone(workout.id, next);
      if (!result.ok) setToggleError(result.message);
      else if (next) setJustMarkedDone(true);
      else onOpenChange(false);
    });
  };

  // Tick exercises off one by one (strength workouts). Saves at once and keeps
  // the dialog open; the last tick completes the workout, any untick reopens it.
  const [ticking, startTick] = useTransition();
  const [tickError, setTickError] = useState<string | null>(null);
  // Draft rows as first loaded, in saved order: exercise `i` of the saved
  // structure is draft row `savedExerciseIds[i]` until the form is saved.
  const [savedExerciseIds] = useState(() =>
    fields.draft?.kind === "strength" ? fields.draft.exercises.map((e) => e.id) : [],
  );
  const tickExercise = (index: number, done: boolean) => {
    if (!workout) return;
    const structure = withExerciseDone(workout.structure, index, done);
    const progress = exerciseProgress(structure);
    if (!structure || !progress) return;
    const completes = done && progress.done === progress.total;
    const reopens = !done && workout.done;
    const next: Workout = {
      ...workout,
      structure,
      ...(completes && { done: true, completedAt: workout.completedAt ?? new Date() }),
      ...(reopens && { done: false, completedAt: null }),
    };
    // Keep the form's draft in step, so "Save changes" doesn't undo the tick.
    const draft = fields.draft;
    const rowId = savedExerciseIds[index];
    if (draft?.kind === "strength" && rowId) {
      fields.setDraft(withDraftExerciseDone(draft, rowId, done));
    }
    setTickError(null);
    startTick(async () => {
      onOptimistic({ kind: "update", workout: next });
      const result = await setExerciseDone(workout.id, index, done);
      if (!result.ok) setTickError(result.message);
    });
  };
  const exercises = workout?.structure?.kind === "strength" ? workout.structure.exercises : [];
  // Exercises this workout set a personal record in (computed on the server).
  const records =
    workout && calendar.records[workout.id]?.length ? calendar.records[workout.id] : null;
  const progress = exerciseProgress(workout?.structure);

  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const structureErrors = state.status === "error" ? state.structureErrors : undefined;
  const busy = pending || deleting || toggling;
  const displayDate = workout?.date ?? dateIso;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] transition-[scale,opacity] data-[nested-dialog-open]:scale-95 data-[nested-dialog-open]:opacity-40 sm:max-w-md">
        <form action={formAction} className="contents">
          {workout && <input type="hidden" name="workoutId" value={workout.id} />}
          {!editing && <input type="hidden" name="date" value={dateIso} />}
          {calendar.ownerId && <input type="hidden" name="owner" value={calendar.ownerId} />}
          <input type="hidden" name="structure" value={fields.structureJson} />
          <DialogHeader>
            {onAddEvent && !editing && (
              <AddKindToggle
                value="workout"
                onChange={(next) => next === "event" && onAddEvent()}
                disabled={busy}
              />
            )}
            <DialogTitle>
              {readOnly ? "Workout" : editing ? "Edit workout" : "Add workout"}
            </DialogTitle>
            <DialogDescription>
              {format(parseISO(displayDate), "EEEE, d MMMM yyyy")}
              {from && (
                <>
                  {" · "}
                  <span data-slot="assigned-marker">from {from}</span>
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          {/* Only the body scrolls, so header and actions stay visible on small screens. */}
          <div className="-mx-4 flex min-h-0 flex-col gap-4 overflow-y-auto px-4 py-0.5">
            {workout && (
              <div
                data-slot="workout-status"
                className={cn(
                  "flex items-center justify-between gap-3 rounded-lg border px-3 py-2",
                  workout.done && "bg-muted",
                )}
              >
                <div className="flex min-w-0 items-center gap-2 text-sm">
                  {workout.done ? (
                    <CircleCheck className="text-brand size-4 shrink-0" aria-hidden />
                  ) : (
                    <span className="size-4 shrink-0 rounded-full border-2" aria-hidden />
                  )}
                  <span className="truncate">
                    {workout.done
                      ? workout.completedAt
                        ? `Done on ${format(new Date(workout.completedAt), "d MMM")}`
                        : "Done"
                      : "Planned"}
                  </span>
                </div>
                {!trainer && (
                  <Button
                    type="button"
                    size="sm"
                    variant={workout.done ? "ghost" : "outline"}
                    onClick={toggleDone}
                    disabled={busy}
                  >
                    {workout.done ? (
                      <RotateCcw data-icon="inline-start" />
                    ) : (
                      <Check data-icon="inline-start" />
                    )}
                    {toggling ? "Saving…" : workout.done ? "Mark as not done" : "Mark as done"}
                  </Button>
                )}
              </div>
            )}
            {workout && records && (
              <p data-slot="workout-records" className="flex min-w-0 items-center gap-2 text-sm">
                <PrBadge label="Personal record" className="h-4 px-1 sm:h-5 sm:px-1.5 sm:text-xs" />
                <span className="truncate">{records.join(", ")}</span>
              </p>
            )}
            {toggleError && (
              <p role="alert" className="text-destructive text-sm">
                {toggleError}
              </p>
            )}
            {workout && stravaMatches.length > 0 && (
              <StravaSuggestionsSection
                workout={workout}
                suggestions={stravaMatches}
                disabled={busy}
                onOptimistic={onOptimistic}
                onUsed={() => setStravaUses((n) => n + 1)}
              />
            )}
            {workout?.done && (
              <WorkoutFeedbackSection
                // Remount when done flips so the section starts fresh (and
                // expanded) right after "Mark as done" or "Use this".
                key={`${justMarkedDone ? "just-done" : "done"}-${stravaUses}`}
                workout={workout}
                defaultOpen={justMarkedDone || stravaUses > 0}
                disabled={busy}
                readOnly={trainer}
              />
            )}
            {workout && progress && exercises.length > 0 && (
              <section
                data-slot="exercise-checklist"
                aria-labelledby="exercise-checklist-title"
                aria-describedby="exercise-checklist-hint"
                aria-busy={ticking || undefined}
                className="flex flex-col gap-1.5"
              >
                <div className="flex flex-col gap-0.5">
                  <h3 id="exercise-checklist-title" className="text-sm font-medium">
                    Exercise checklist
                  </h3>
                  <p id="exercise-checklist-hint" className="text-muted-foreground text-xs">
                    {`${progress.done} of ${progress.total} exercise${progress.total === 1 ? "" : "s"}${trainer ? " ticked" : " · workout completes when all are ticked"}`}
                  </p>
                </div>
                <ul className="divide-y rounded-lg border">
                  {exercises.map((exercise, i) => {
                    const checked = exercise.done === true;
                    return (
                      <li key={i}>
                        <label
                          className={cn(
                            "flex items-center gap-3 px-3 py-2 transition-colors",
                            !trainer && "hover:bg-muted/60 cursor-pointer",
                            (pending || deleting || toggling) && "pointer-events-none opacity-60",
                          )}
                        >
                          {trainer ? (
                            // Only the student ticks exercises; show the state as a marker.
                            <span
                              role="img"
                              aria-label={checked ? "Ticked" : "Not ticked"}
                              className={cn(
                                "grid size-4 shrink-0 place-items-center rounded border",
                                checked && "bg-brand border-brand text-brand-foreground",
                              )}
                            >
                              {checked && <Check className="size-3" strokeWidth={3} aria-hidden />}
                            </span>
                          ) : (
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => tickExercise(i, e.target.checked)}
                              disabled={pending || deleting || toggling}
                              className="accent-brand focus-visible:ring-ring/50 size-4 shrink-0 cursor-pointer rounded outline-none focus-visible:ring-3 dark:scheme-dark"
                            />
                          )}
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span
                              className={cn(
                                "truncate text-sm",
                                checked && "text-muted-foreground line-through",
                              )}
                            >
                              {exercise.name}
                            </span>
                            <span className="text-muted-foreground truncate text-xs tabular-nums">
                              {summarizeSets(exercise)}
                            </span>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
                {tickError && (
                  <p role="alert" className="text-destructive text-sm">
                    {tickError}
                  </p>
                )}
              </section>
            )}
            <FieldGroup>
              {editing && (
                <Field data-invalid={errors?.date ? true : undefined}>
                  <FieldLabel htmlFor="workout-date">Date</FieldLabel>
                  <input
                    id="workout-date"
                    name="date"
                    type="date"
                    required
                    defaultValue={workout.date}
                    onChange={(e) => setDate(e.target.value)}
                    aria-invalid={!!errors?.date}
                    readOnly={readOnly}
                    className="border-input focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive dark:bg-input/30 h-8 w-full rounded-lg border bg-transparent px-2.5 text-sm outline-none focus-visible:ring-3"
                  />
                  {errors?.date && <FieldError>{errors.date}</FieldError>}
                </Field>
              )}

              <WorkoutFields
                idPrefix="workout"
                fields={fields}
                defaultNotes={workout?.notes}
                errors={errors}
                structureErrors={structureErrors}
                disabled={busy}
                readOnly={readOnly}
              />

              {!readOnly && (
                <RepeatWeeklyField
                  date={date}
                  includesWorkout={!editing}
                  error={errors?.repeatUntil}
                  disabled={busy}
                />
              )}
            </FieldGroup>

            {state.status === "error" && !errors && (
              <p role="alert" className="text-destructive text-sm">
                {state.message}
              </p>
            )}

            {/* Owner and trainer comment on any workout, even one the trainer can't edit. */}
            {workout && <WorkoutCommentsSection workoutId={workout.id} />}
          </div>

          <DialogFooter className="sm:justify-between">
            {editing && !readOnly ? (
              <Button
                type="button"
                variant="destructive"
                onClick={() => setConfirmOpen(true)}
                disabled={busy}
              >
                <Trash2 data-icon="inline-start" />
                Delete
              </Button>
            ) : (
              <span className="hidden sm:block" />
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button
                type="button"
                variant="ghost"
                onClick={() => onOpenChange(false)}
                disabled={busy}
              >
                {readOnly ? "Close" : "Cancel"}
              </Button>
              {!readOnly && (
                <Button type="submit" disabled={busy || !fields.type}>
                  {editing ? <Save data-icon="inline-start" /> : <Plus data-icon="inline-start" />}
                  {pending ? "Saving…" : editing ? "Save changes" : "Add workout"}
                </Button>
              )}
            </div>
          </DialogFooter>
        </form>
      </DialogContent>

      {workout && (
        <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete this workout?</AlertDialogTitle>
              <AlertDialogDescription>
                {`${WORKOUT_TYPE_META[workout.type].label} on ${format(parseISO(workout.date), "d MMMM yyyy")} will be removed. This can't be undone.`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {deleteError && (
              <p role="alert" className="text-destructive text-sm">
                {deleteError}
              </p>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={confirmDelete} disabled={deleting}>
                {deleting ? "Deleting…" : "Delete"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </Dialog>
  );
}
