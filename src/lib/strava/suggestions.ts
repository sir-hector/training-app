/**
 * Strava suggestions: the owner's matching Strava activities on their
 * calendar, and confirming one ("Use this", "Add as done workout"), which
 * turns its time and distance into ordinary workout feedback.
 *
 * **Owner-only, in SQL.** Every function takes the `CalendarScope` and puts
 * both `user_id = viewer` and `user_id = owner` in its WHERE clauses, so a
 * trainer's scope (viewer ≠ owner) matches no row by construction; the
 * early return on `access` only saves the round trip. Once confirmed, the
 * values are the workout's own feedback: a trainer sees them like any other
 * feedback, never the activity's name or that it came from Strava.
 */
import { and, asc, eq, gte, isNull, lte, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db";
import { stravaActivities, workouts, type Workout } from "@/db/schema";
import type { CalendarScope } from "@/lib/calendar";
import { FEEDBACK_LIMITS, type WorkoutFeedback } from "@/lib/workout-feedback";
import type { WorkoutType } from "@/lib/workout-types";
import { matchActivities, suggestedWorkoutType } from "./match";

/** One activity as the calendar shows it to its owner. */
export type StravaSuggestion = {
  id: number;
  /** The athlete's local day, "YYYY-MM-DD". */
  date: string;
  sportType: string;
  name: string;
  distanceM: number;
  movingTimeS: number;
  /** What "Add as done workout" starts with. */
  workoutType: WorkoutType;
};

/** The owner's suggestions for a date range. */
export type StravaCalendar = {
  /** Matching activities by workout id, closest duration first. */
  byWorkout: Record<string, StravaSuggestion[]>;
  /** Activities that match no workout, by date: the day chips. */
  unmatched: Record<string, StravaSuggestion[]>;
};

export const EMPTY_STRAVA_CALENDAR: StravaCalendar = { byWorkout: {}, unmatched: {} };

function isOwn(scope: CalendarScope): boolean {
  return scope.access === "owner" && scope.viewerId === scope.ownerId;
}

/** The scope's owner's activities, and only when the viewer is that owner. */
function ownActivity(scope: CalendarScope) {
  return and(
    eq(stravaActivities.userId, scope.viewerId),
    eq(stravaActivities.userId, scope.ownerId),
  );
}

/** The scope's owner's workouts, and only when the viewer is that owner. */
function ownWorkout(scope: CalendarScope) {
  return and(eq(workouts.userId, scope.viewerId), eq(workouts.userId, scope.ownerId));
}

const linked = alias(stravaActivities, "linked");

/** The workout has no activity linked to it yet. */
const noLinkedActivity = (workoutId: unknown) =>
  notExists(
    db
      .select({ one: sql`1` })
      .from(linked)
      .where(eq(linked.workoutId, sql`${workoutId}`)),
  );

/** Feedback minutes from an activity's moving time, null outside 1–1440 (as `movingMinutes`). */
const minutesOf = (movingTimeS: unknown) => sql<number | null>`case
  when round(${movingTimeS} / 60.0) between ${FEEDBACK_LIMITS.durationMin.min}
    and ${FEEDBACK_LIMITS.durationMin.max}
  then round(${movingTimeS} / 60.0)::integer end`;

/** Feedback metres from an activity's distance: null for none (a gym session) or out of range. */
const metresOf = (distanceM: unknown) => sql<number | null>`case
  when ${distanceM} > 0 and ${distanceM} <= ${FEEDBACK_LIMITS.distanceM.max}
  then ${distanceM}::integer end`;

export const stravaSuggestions = {
  /**
   * The owner's unlinked activities from `from`…`to` matched against their
   * workouts in that range (workouts that already have an activity take no
   * other). Empty for anyone but the owner.
   */
  async forRange(scope: CalendarScope, from: string, to: string): Promise<StravaCalendar> {
    if (!isOwn(scope)) return EMPTY_STRAVA_CALENDAR;
    const [activities, candidates] = await Promise.all([
      db
        .select({
          id: stravaActivities.id,
          date: stravaActivities.startDateLocal,
          sportType: stravaActivities.sportType,
          name: stravaActivities.name,
          distanceM: stravaActivities.distanceM,
          movingTimeS: stravaActivities.movingTimeS,
        })
        .from(stravaActivities)
        .where(
          and(
            ownActivity(scope),
            isNull(stravaActivities.workoutId),
            gte(stravaActivities.startDateLocal, from),
            lte(stravaActivities.startDateLocal, to),
          ),
        )
        .orderBy(asc(stravaActivities.id)),
      db
        .select({
          id: workouts.id,
          date: workouts.date,
          type: workouts.type,
          structure: workouts.structure,
          actualDurationMin: workouts.actualDurationMin,
        })
        .from(workouts)
        .where(
          and(
            ownWorkout(scope),
            gte(workouts.date, from),
            lte(workouts.date, to),
            noLinkedActivity(workouts.id),
          ),
        ),
    ]);
    const suggestions = activities.map((a): StravaSuggestion => ({
      ...a,
      workoutType: suggestedWorkoutType(a.sportType),
    }));
    return matchActivities(candidates, suggestions);
  },

  /**
   * "Use this": confirm `activityId` as workout `workoutId`. Marks the
   * workout done and fills actual duration (moving time, whole minutes) and
   * distance, keeping any value the owner already entered, and links the
   * activity so it is never suggested again. Both must be the viewer's own,
   * the activity unlinked (or already linked to this workout: a repeat is
   * harmless) and the workout without another activity. One transaction;
   * null when nothing matched, and then nothing is written.
   */
  async use(scope: CalendarScope, workoutId: string, activityId: number): Promise<Workout | null> {
    if (!isOwn(scope)) return null;
    const ownTarget = db
      .select({ one: sql`1` })
      .from(workouts)
      .where(and(eq(workouts.id, workoutId), ownWorkout(scope)));
    const activity = alias(stravaActivities, "activity");
    // The activity, once statement 1 has linked it to this workout.
    const linkedHere = and(
      eq(activity.id, activityId),
      eq(activity.workoutId, workoutId),
      eq(activity.userId, scope.viewerId),
    );
    const activityValue = (column: typeof activity.movingTimeS | typeof activity.distanceM) =>
      sql`(${db.select({ value: column }).from(activity).where(linkedHere)})`;

    const [, updated] = await db.batch([
      db
        .update(stravaActivities)
        .set({ workoutId })
        .where(
          and(
            eq(stravaActivities.id, activityId),
            ownActivity(scope),
            isNull(stravaActivities.workoutId),
            sql`exists ${ownTarget}`,
            noLinkedActivity(workoutId),
          ),
        ),
      db
        .update(workouts)
        .set({
          done: true,
          completedAt: sql`coalesce(${workouts.completedAt}, now())`,
          actualDurationMin: sql`coalesce(${workouts.actualDurationMin}, ${minutesOf(activityValue(activity.movingTimeS))})`,
          actualDistanceM: sql`coalesce(${workouts.actualDistanceM}, ${metresOf(activityValue(activity.distanceM))})`,
        })
        .where(
          and(
            eq(workouts.id, workoutId),
            ownWorkout(scope),
            sql`exists ${db
              .select({ one: sql`1` })
              .from(activity)
              .where(linkedHere)}`,
          ),
        )
        .returning(),
    ]);
    return updated[0] ?? null;
  },

  /**
   * "Add as done workout": put an unmatched activity on the owner's
   * calendar as a done workout with `input`'s type, date and feedback, and
   * link it. The activity must be the viewer's own and unlinked; otherwise
   * nothing is written and the result is null. One transaction.
   */
  async addAsWorkout(
    scope: CalendarScope,
    activityId: number,
    input: {
      date: string;
      type: WorkoutType;
      feedback: Pick<WorkoutFeedback, "actualDurationMin" | "actualDistanceM">;
    },
  ): Promise<Workout | null> {
    if (!isOwn(scope)) return null;
    const id = crypto.randomUUID();
    // Insert, claim the activity, and take the workout back out if the
    // claim matched nothing: all or nothing, in one transaction.
    const [inserted, , removed] = await db.batch([
      db
        .insert(workouts)
        .values({
          id,
          userId: scope.viewerId,
          createdBy: scope.viewerId,
          date: input.date,
          type: input.type,
          done: true,
          completedAt: sql`now()`,
          actualDurationMin: input.feedback.actualDurationMin,
          actualDistanceM: input.feedback.actualDistanceM,
        })
        .returning(),
      db
        .update(stravaActivities)
        .set({ workoutId: id })
        .where(
          and(
            eq(stravaActivities.id, activityId),
            ownActivity(scope),
            isNull(stravaActivities.workoutId),
          ),
        ),
      db
        .delete(workouts)
        .where(and(eq(workouts.id, id), ownWorkout(scope), noLinkedActivity(id)))
        .returning({ id: workouts.id }),
    ]);
    if (removed.length > 0) return null;
    return inserted[0] ?? null;
  },
};
