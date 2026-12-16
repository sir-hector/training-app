"use client";

import { useActionState, useState } from "react";
import { format, parseISO } from "date-fns";
import { Plus } from "lucide-react";
import { addStravaActivityAsWorkout, type AddStravaWorkoutState } from "@/app/app/strava-actions";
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
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PoweredByStrava } from "@/components/strava/powered-by-strava";
import { movingMinutes } from "@/lib/strava/match";
import type { StravaSuggestion } from "@/lib/strava/suggestions";
import { FEEDBACK_FIELDS, formatKm } from "@/lib/workout-feedback";
import { WORKOUT_TYPES, WORKOUT_TYPE_META, type WorkoutType } from "@/lib/workout-types";
import { activityName, activitySummary } from "./strava-suggestions-section";

const initial: AddStravaWorkoutState = { status: "idle" };
const TYPE_ITEMS = WORKOUT_TYPES.map((t) => ({ value: t, label: WORKOUT_TYPE_META[t].label }));

type Props = {
  activity: StravaSuggestion;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/**
 * "Add as done workout" for a Strava activity that matched no workout: type,
 * date, duration and distance start from the activity and can be changed.
 * The parent remounts it per opening (via `key`). Owner's calendar only.
 */
export function StravaActivityDialog({ activity, open, onOpenChange }: Props) {
  const [type, setType] = useState<WorkoutType | null>(activity.workoutType);
  const minutes = movingMinutes(activity.movingTimeS);
  const [state, formAction, pending] = useActionState(
    async (prev: AddStravaWorkoutState, formData: FormData) => {
      const result = await addStravaActivityAsWorkout(prev, formData);
      if (result.status === "success") onOpenChange(false);
      return result;
    },
    initial,
  );
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const name = activityName(activity);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-md">
        <form action={formAction} className="contents">
          <input type="hidden" name="activityId" value={activity.id} />
          <DialogHeader>
            <DialogTitle>Add as done workout</DialogTitle>
            <DialogDescription>
              {`Strava: ${name} · ${format(parseISO(activity.date), "EEEE, d MMMM")}`}
            </DialogDescription>
          </DialogHeader>

          <div className="-mx-4 flex min-h-0 flex-col gap-4 overflow-y-auto px-4 py-0.5">
            <div
              data-slot="strava-activity"
              className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2"
            >
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-sm">{name}</span>
                <span className="text-muted-foreground truncate text-xs tabular-nums">
                  {activitySummary(activity)}
                </span>
              </div>
              <PoweredByStrava />
            </div>

            <FieldGroup>
              <Field data-invalid={errors?.type ? true : undefined}>
                <FieldLabel htmlFor="strava-workout-type">Type</FieldLabel>
                <Select
                  items={TYPE_ITEMS}
                  name="type"
                  value={type}
                  onValueChange={(v) => setType(v as WorkoutType | null)}
                  required
                  disabled={pending}
                >
                  <SelectTrigger id="strava-workout-type" aria-invalid={!!errors?.type}>
                    <SelectValue placeholder="Pick a type" />
                  </SelectTrigger>
                  <SelectContent>
                    {WORKOUT_TYPES.map((t) => {
                      const Icon = WORKOUT_TYPE_META[t].icon;
                      return (
                        <SelectItem key={t} value={t}>
                          <Icon className="size-4" aria-hidden />
                          {WORKOUT_TYPE_META[t].label}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
                {errors?.type && <FieldError>{errors.type}</FieldError>}
              </Field>

              <Field data-invalid={errors?.date ? true : undefined}>
                <FieldLabel htmlFor="strava-workout-date">Date</FieldLabel>
                <input
                  id="strava-workout-date"
                  name="date"
                  type="date"
                  required
                  defaultValue={activity.date}
                  aria-invalid={!!errors?.date}
                  disabled={pending}
                  className="border-input focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive dark:bg-input/30 h-8 w-full rounded-lg border bg-transparent px-2.5 text-sm outline-none focus-visible:ring-3 dark:scheme-dark"
                />
                {errors?.date && <FieldError>{errors.date}</FieldError>}
              </Field>

              <div className="grid grid-cols-2 gap-3">
                <Field data-invalid={errors?.actualDurationMin ? true : undefined}>
                  <FieldLabel htmlFor="strava-workout-duration">Duration (min)</FieldLabel>
                  <Input
                    id="strava-workout-duration"
                    name={FEEDBACK_FIELDS.actualDurationMin}
                    type="number"
                    inputMode="numeric"
                    step={1}
                    defaultValue={minutes ?? ""}
                    aria-invalid={!!errors?.actualDurationMin}
                    disabled={pending}
                  />
                  {errors?.actualDurationMin && <FieldError>{errors.actualDurationMin}</FieldError>}
                </Field>
                <Field data-invalid={errors?.actualDistanceM ? true : undefined}>
                  <FieldLabel htmlFor="strava-workout-distance">Distance (km)</FieldLabel>
                  <Input
                    id="strava-workout-distance"
                    name={FEEDBACK_FIELDS.actualDistanceKm}
                    type="text"
                    inputMode="decimal"
                    defaultValue={activity.distanceM > 0 ? formatKm(activity.distanceM) : ""}
                    aria-invalid={!!errors?.actualDistanceM}
                    disabled={pending}
                  />
                  {errors?.actualDistanceM && <FieldError>{errors.actualDistanceM}</FieldError>}
                </Field>
              </div>
            </FieldGroup>

            {state.status === "error" && (
              <p role="alert" className="text-destructive text-sm">
                {state.message}
              </p>
            )}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
              disabled={pending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending || !type}>
              <Plus data-icon="inline-start" />
              {pending ? "Adding…" : "Add as done workout"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
