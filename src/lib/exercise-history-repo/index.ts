import { and, asc, eq, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { workouts } from "@/db/schema";
import type { CalendarScope } from "@/lib/calendar";
import {
  exerciseHistories,
  recordsByWorkout,
  type ExerciseHistory,
  type HistoryWorkout,
} from "@/lib/exercise-history";

export type { ExerciseHistory };

/**
 * The owner's strength workouts up to `until`, oldest first (same-day ones
 * in the order they were added), with only what history needs.
 */
function strengthWorkouts(ownerId: string, until: string): Promise<HistoryWorkout[]> {
  return db
    .select({ id: workouts.id, date: workouts.date, structure: workouts.structure })
    .from(workouts)
    .where(
      and(
        eq(workouts.userId, ownerId),
        lte(workouts.date, until),
        sql`${workouts.structure}->>'kind' = 'strength'`,
      ),
    )
    .orderBy(asc(workouts.date), asc(workouts.createdAt), asc(workouts.id));
}

/**
 * Exercise history and personal records seen through a calendar scope:
 * computed on read from the owner's workouts, nothing stored. The owner
 * and their trainer read it like the rest of the stats ("see calendar,
 * workouts, stats" in ADR 0001); anyone else has no scope to pass, since
 * `resolveCalendar` returns null for them. Read-only by design.
 */
export const calendarExerciseHistory = {
  /** Every exercise's history, most recently done first. */
  async list(scope: CalendarScope, today: string): Promise<ExerciseHistory[]> {
    return exerciseHistories(await strengthWorkouts(scope.ownerId, today), today);
  },

  /**
   * Workouts dated `from`…`to` that set a personal record, by id, with the
   * exercises that did. Records need the history before `from`, so this
   * reads every strength workout up to the end of the range (or today).
   */
  async records(
    scope: CalendarScope,
    from: string,
    to: string,
    today: string,
  ): Promise<Record<string, string[]>> {
    if (from > today) return {};
    const until = to < today ? to : today;
    const histories = exerciseHistories(await strengthWorkouts(scope.ownerId, until), today);
    return recordsByWorkout(histories, { from, to: until });
  },
};
