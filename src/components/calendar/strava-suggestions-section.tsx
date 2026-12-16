"use client";

import { useState, useTransition } from "react";
import { Check } from "lucide-react";
import { confirmStravaActivity } from "@/app/app/strava-actions";
import type { Workout } from "@/db/schema";
import { Button } from "@/components/ui/button";
import { PoweredByStrava } from "@/components/strava/powered-by-strava";
import { formatMovingTime, movingMinutes } from "@/lib/strava/match";
import type { StravaSuggestion } from "@/lib/strava/suggestions";
import { formatDistanceKm } from "@/lib/workout-feedback";
import type { OptimisticChange } from "./workout-dialog";

/** An activity's name, or a stand-in for an untitled one. */
export function activityName(a: Pick<StravaSuggestion, "name">): string {
  return a.name || "Strava activity";
}

/** "10.23 km · 50 min", or just the time for an activity without distance. */
export function activitySummary(a: Pick<StravaSuggestion, "distanceM" | "movingTimeS">): string {
  return [a.distanceM > 0 && formatDistanceKm(a.distanceM), formatMovingTime(a.movingTimeS)]
    .filter(Boolean)
    .join(" · ");
}

type Props = {
  workout: Workout;
  /** The owner's matching activities, closest duration first. */
  suggestions: StravaSuggestion[];
  disabled?: boolean;
  /** Called inside a transition so the card reflects "Use this" at once. */
  onOptimistic: (change: OptimisticChange) => void;
  /** After the server confirmed it. */
  onUsed: () => void;
};

/**
 * "From Strava": the owner's activities that could be this workout, each
 * with "Use this", which marks it done and fills duration and distance
 * (keeping anything already entered). Render only on the owner's own
 * calendar.
 */
export function StravaSuggestionsSection({
  workout,
  suggestions,
  disabled = false,
  onOptimistic,
  onUsed,
}: Props) {
  const [pending, startTransition] = useTransition();
  const [usingId, setUsingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const use = (s: StravaSuggestion) => {
    setError(null);
    setUsingId(s.id);
    startTransition(async () => {
      onOptimistic({
        kind: "update",
        workout: {
          ...workout,
          done: true,
          completedAt: workout.completedAt ?? new Date(),
          actualDurationMin: workout.actualDurationMin ?? movingMinutes(s.movingTimeS),
          actualDistanceM: workout.actualDistanceM ?? (s.distanceM > 0 ? s.distanceM : null),
        },
      });
      const result = await confirmStravaActivity(workout.id, s.id);
      if (result.ok) onUsed();
      else setError(result.message);
    });
  };

  return (
    <section
      data-slot="strava-suggestions"
      aria-labelledby="strava-suggestions-title"
      aria-busy={pending || undefined}
      className="flex flex-col gap-1 rounded-lg border px-3 pt-2 pb-1"
    >
      <div className="flex items-center justify-between gap-3">
        <h3 id="strava-suggestions-title" className="text-sm font-medium">
          From Strava
        </h3>
        <PoweredByStrava />
      </div>
      <ul className="flex flex-col divide-y">
        {suggestions.map((s) => (
          <li key={s.id} className="flex items-center gap-3 py-2">
            <div className="flex min-w-0 flex-1 flex-col">
              <span id={`strava-activity-${s.id}`} className="truncate text-sm">
                {activityName(s)}
              </span>
              <span className="text-muted-foreground truncate text-xs tabular-nums">
                {activitySummary(s)}
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => use(s)}
              disabled={disabled || pending}
              aria-describedby={`strava-activity-${s.id}`}
            >
              <Check data-icon="inline-start" />
              {pending && usingId === s.id ? "Saving…" : "Use this"}
            </Button>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="text-destructive pb-2 text-sm">
          {error}
        </p>
      )}
    </section>
  );
}
