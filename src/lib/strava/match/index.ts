/**
 * Strava suggestions: which imported Strava activity could be which planned
 * workout. Pure (no I/O), so the rules are unit-tested on their own; the
 * owner-only reads and writes are in `../suggestions`.
 */
import type { WorkoutStructure } from "@/lib/workout-structure";
import type { WorkoutType } from "@/lib/workout-types";

const RUN: readonly WorkoutType[] = ["run", "long_run", "tempo", "interval"];
const RIDE: readonly WorkoutType[] = ["bike"];
const STRENGTH: readonly WorkoutType[] = ["gym", "strength"];
const MOBILITY: readonly WorkoutType[] = ["mobility"];
const OTHER: readonly WorkoutType[] = ["other"];

const BY_SPORT: Readonly<Record<string, readonly WorkoutType[]>> = {
  Run: RUN,
  TrailRun: RUN,
  VirtualRun: RUN,
  Ride: RIDE,
  VirtualRide: RIDE,
  GravelRide: RIDE,
  MountainBikeRide: RIDE,
  EBikeRide: RIDE,
  WeightTraining: STRENGTH,
  Crossfit: STRENGTH,
  Workout: STRENGTH,
  Yoga: MOBILITY,
  Pilates: MOBILITY,
};

/**
 * The workout types a Strava sport type can confirm, most likely first.
 * Anything not listed (swims, walks, hikes, skis…) is "other".
 */
export function workoutTypesFor(sportType: string): readonly WorkoutType[] {
  return Object.hasOwn(BY_SPORT, sportType) ? BY_SPORT[sportType] : OTHER;
}

/** The type "Add as done workout" starts with: the first of `workoutTypesFor`. */
export function suggestedWorkoutType(sportType: string): WorkoutType {
  return workoutTypesFor(sportType)[0];
}

/** An imported activity, as matching needs it. */
export type MatchActivity = {
  id: number;
  /** The athlete's local day, "YYYY-MM-DD". */
  date: string;
  sportType: string;
  movingTimeS: number;
};

/** A workout, as matching needs it; a full `Workout` row fits. */
export type MatchWorkout = {
  id: string;
  date: string;
  type: WorkoutType;
  structure: WorkoutStructure | null;
  actualDurationMin: number | null;
};

export type Matches<A extends MatchActivity> = {
  /** Activities that could be each workout, closest duration first; only workouts with any. */
  byWorkout: Record<string, A[]>;
  /** Activities that match no workout on their day, by date: the "Strava: …" chips. */
  unmatched: Record<string, A[]>;
};

/** The minutes a workout is expected to take: what was recorded, else what was planned. */
function targetMinutes(w: MatchWorkout): number | null {
  if (w.actualDurationMin !== null) return w.actualDurationMin;
  if (w.structure?.kind === "endurance" && w.structure.durationMin !== undefined) {
    return w.structure.durationMin;
  }
  return null;
}

/**
 * Pair unlinked activities with workouts: same local date, and a sport type
 * that maps to the workout's type. An activity may be offered on several
 * workouts (two runs on one day); once it is used it is linked and no longer
 * passed in. Several matches on one workout come closest to its duration
 * first (recorded, else planned); with no duration to go by, longest first.
 *
 * Pass only activities not yet linked to a workout, and only workouts that
 * have no linked activity: each workout takes one activity.
 */
export function matchActivities<A extends MatchActivity>(
  workouts: readonly MatchWorkout[],
  activities: readonly A[],
): Matches<A> {
  const workoutsByDay = new Map<string, MatchWorkout[]>();
  for (const w of workouts) {
    const day = workoutsByDay.get(w.date);
    if (day) day.push(w);
    else workoutsByDay.set(w.date, [w]);
  }

  const byWorkout: Record<string, A[]> = {};
  const unmatched: Record<string, A[]> = {};
  for (const a of activities) {
    const types = workoutTypesFor(a.sportType);
    const fits = (workoutsByDay.get(a.date) ?? []).filter((w) => types.includes(w.type));
    if (fits.length === 0) {
      (unmatched[a.date] ??= []).push(a);
      continue;
    }
    for (const w of fits) (byWorkout[w.id] ??= []).push(a);
  }

  const targets = new Map(workouts.map((w) => [w.id, targetMinutes(w)]));
  for (const [workoutId, list] of Object.entries(byWorkout)) {
    const target = targets.get(workoutId) ?? null;
    list.sort((a, b) => {
      const order =
        target === null
          ? b.movingTimeS - a.movingTimeS
          : Math.abs(a.movingTimeS - target * 60) - Math.abs(b.movingTimeS - target * 60);
      return order || a.id - b.id;
    });
  }
  for (const list of Object.values(unmatched)) list.sort((a, b) => a.id - b.id);
  return { byWorkout, unmatched };
}

/** Moving time as whole minutes for workout feedback, or null when outside 1–1440. */
export function movingMinutes(movingTimeS: number): number | null {
  const minutes = Math.round(movingTimeS / 60);
  return minutes >= 1 && minutes <= 1440 ? minutes : null;
}

/** "49 min", "1 h 05 min": an activity's moving time for the suggestion panel. */
export function formatMovingTime(movingTimeS: number): string {
  const minutes = Math.round(movingTimeS / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}
