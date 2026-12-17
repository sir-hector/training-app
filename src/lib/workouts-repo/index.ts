import { and, asc, eq, gte, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { workouts, type Workout } from "@/db/schema";
import type { WorkoutFeedback } from "@/lib/workout-feedback";
import { withoutExerciseDone, type WorkoutStructure } from "@/lib/workout-structure";
import type { WorkoutType } from "@/lib/workout-types";

export type { Workout };

export type UpdateWorkoutPatch = {
  /** "YYYY-MM-DD" */
  date?: string;
  type?: WorkoutType;
  notes?: string | null;
  /** `null` clears it; omit to leave it unchanged. Validate before calling. */
  structure?: WorkoutStructure | null;
};

export type CreateWorkoutInput = {
  /** "YYYY-MM-DD" */
  date: string;
  /** The acting user: the owner, or their trainer for an assigned workout. */
  createdBy: string;
  type: WorkoutType;
  notes?: string | null;
  /** Validate with `workout-structure` before calling. */
  structure?: WorkoutStructure | null;
};

/** Every editable field of a workout, for an update that also repeats it. */
export type WorkoutFields = {
  /** "YYYY-MM-DD" */
  date: string;
  type: WorkoutType;
  notes: string | null;
  structure: WorkoutStructure | null;
};

/**
 * Narrows `update`, `delete` and `findById` beyond the owner. A trainer
 * passes `{ createdBy: trainerId }` so only the workouts they added match;
 * the constraint is part of the WHERE clause, never a separate check.
 */
export type WorkoutScope = {
  createdBy?: string;
};

function normalizeNotes(notes: string | null | undefined): string | null {
  const trimmed = notes?.trim();
  return trimmed ? trimmed : null;
}

/** `user_id = userId AND id = id [AND created_by = scope.createdBy]`. */
function matches(userId: string, id: string, scope: WorkoutScope) {
  return and(
    eq(workouts.userId, userId),
    eq(workouts.id, id),
    scope.createdBy === undefined ? undefined : eq(workouts.createdBy, scope.createdBy),
  );
}

/**
 * Data access for workouts. **Every method takes `userId` first and scopes
 * its query to it.** `userId` is the calendar's owner: no method here can
 * return or touch another user's rows; that invariant is the one
 * security-critical rule in the app (see PRD and ADR 0001).
 *
 * A trainer acts on a student's calendar through `lib/calendar`, which
 * passes the owner's id here plus a `WorkoutScope` on writes. `setDone`,
 * `setExerciseDone` and `setFeedback` take no scope: they are owner-only by
 * construction, since every caller hands them the signed-in user's own id.
 *
 * Callers (server actions, route handlers) resolve ids from `auth()` and
 * never touch Drizzle directly.
 */
export const workoutsRepo = {
  async create(userId: string, input: CreateWorkoutInput): Promise<Workout> {
    const [row] = await db
      .insert(workouts)
      .values({
        userId,
        createdBy: input.createdBy,
        date: input.date,
        type: input.type,
        notes: normalizeNotes(input.notes),
        structure: input.structure ?? null,
      })
      .returning();
    return row;
  },

  /**
   * Insert several workouts in one statement, so they are all written or
   * none is. Returns them in input order; an empty list writes nothing.
   */
  async createMany(userId: string, inputs: readonly CreateWorkoutInput[]): Promise<Workout[]> {
    if (inputs.length === 0) return [];
    return db
      .insert(workouts)
      .values(
        inputs.map((input) => ({
          userId,
          createdBy: input.createdBy,
          date: input.date,
          type: input.type,
          notes: normalizeNotes(input.notes),
          structure: input.structure ?? null,
        })),
      )
      .returning();
  },

  /**
   * Save `fields` on a workout and add `weeks` weekly copies of the saved
   * workout after its date, created by `createdBy`, in one `db.batch`
   * (one transaction). The copies are inserted by `INSERT … SELECT` from
   * the same `user_id = userId AND id = id [AND created_by]` match as the
   * update, so when the update matches no row (not this user's workout, or
   * outside `scope`) nothing is written at all and this returns null.
   *
   * A copy is a fresh planned workout: same type, notes and structure with
   * exercise ticks cleared, never done, no feedback.
   */
  async updateAndRepeat(
    userId: string,
    id: string,
    fields: WorkoutFields,
    weeks: number,
    createdBy: string,
    scope: WorkoutScope = {},
  ): Promise<{ workout: Workout; copies: number } | null> {
    if (!Number.isInteger(weeks) || weeks < 1) {
      throw new RangeError(`weeks must be a positive integer, got ${weeks}`);
    }
    const notes = normalizeNotes(fields.notes);
    const structure = fields.structure
      ? JSON.stringify(withoutExerciseDone(fields.structure))
      : null;
    const [updated, copies] = await db.batch([
      db
        .update(workouts)
        .set({ date: fields.date, type: fields.type, notes, structure: fields.structure })
        .where(matches(userId, id, scope))
        .returning(),
      db
        .insert(workouts)
        .select(
          db
            .select({
              // Same keys, same order as the table definition.
              id: sql`gen_random_uuid()`.as("id"),
              userId: workouts.userId,
              createdBy: sql`${createdBy}::text`.as("created_by"),
              date: sql`${fields.date}::date + copy_week.n * 7`.as("date"),
              type: sql`${fields.type}::workout_type`.as("type"),
              notes: sql`${notes}::text`.as("notes"),
              structure: sql`${structure}::jsonb`.as("structure"),
              done: sql`false`.as("done"),
              completedAt: sql`null::timestamptz`.as("completed_at"),
              effort: sql`null::integer`.as("effort"),
              actualDurationMin: sql`null::integer`.as("actual_duration_min"),
              actualDistanceM: sql`null::integer`.as("actual_distance_m"),
              pain: sql`false`.as("pain"),
              painLocation: sql`null::text`.as("pain_location"),
              feedbackNote: sql`null::text`.as("feedback_note"),
              createdAt: sql`now()`.as("created_at"),
              updatedAt: sql`now()`.as("updated_at"),
            })
            .from(workouts)
            .crossJoin(sql`generate_series(1, ${weeks}::integer) as copy_week(n)`)
            .where(matches(userId, id, scope)),
        )
        .returning({ id: workouts.id }),
    ]);
    const workout = updated[0];
    return workout ? { workout, copies: copies.length } : null;
  },

  /**
   * Workouts for `userId` with `from <= date <= to` (both "YYYY-MM-DD",
   * inclusive), ordered by date then creation time.
   */
  async listByDateRange(userId: string, from: string, to: string): Promise<Workout[]> {
    return db
      .select()
      .from(workouts)
      .where(and(eq(workouts.userId, userId), gte(workouts.date, from), lte(workouts.date, to)))
      .orderBy(asc(workouts.date), asc(workouts.createdAt));
  },

  /**
   * Apply a partial update. Returns the updated row, or null when the
   * workout doesn't exist for this user (or doesn't match `scope`); nothing
   * is written in that case.
   */
  async update(
    userId: string,
    id: string,
    patch: UpdateWorkoutPatch,
    scope: WorkoutScope = {},
  ): Promise<Workout | null> {
    const set: Partial<typeof workouts.$inferInsert> = {};
    if (patch.date !== undefined) set.date = patch.date;
    if (patch.type !== undefined) set.type = patch.type;
    if (patch.notes !== undefined) set.notes = normalizeNotes(patch.notes);
    if (patch.structure !== undefined) set.structure = patch.structure;
    if (Object.keys(set).length === 0) return this.findById(userId, id, scope);

    const [row] = await db
      .update(workouts)
      .set(set)
      .where(matches(userId, id, scope))
      .returning();
    return row ?? null;
  },

  /**
   * Delete a workout. Returns false when it doesn't exist for this user (or
   * doesn't match `scope`).
   */
  async delete(userId: string, id: string, scope: WorkoutScope = {}): Promise<boolean> {
    const rows = await db
      .delete(workouts)
      .where(matches(userId, id, scope))
      .returning({ id: workouts.id });
    return rows.length > 0;
  },

  /**
   * Mark a workout done or not done. Turning it on stamps `completed_at`
   * (keeping the original stamp if it was already done); turning it off
   * clears it. Returns null when the workout doesn't exist for this user.
   */
  async setDone(userId: string, id: string, done: boolean): Promise<Workout | null> {
    const [row] = await db
      .update(workouts)
      .set({
        done,
        completedAt: done ? sql`coalesce(${workouts.completedAt}, now())` : null,
      })
      .where(and(eq(workouts.userId, userId), eq(workouts.id, id)))
      .returning();
    return row ?? null;
  },

  /**
   * Tick exercise `index` of a strength workout off (or back on) and apply
   * the rule linking exercises to the workout:
   * - ticking the last unticked exercise marks the workout done (stamping
   *   `completed_at` like `setDone`, keeping an existing stamp);
   * - unticking any exercise of a done workout marks it not done.
   * Otherwise `done`/`completed_at` are left alone.
   *
   * One UPDATE scoped by user and id: the jsonb is patched in place with
   * `jsonb_set` / `#-` (only that exercise's `done` key), so two quick ticks
   * on different exercises can't overwrite each other the way a read-modify-
   * write of the whole structure could, and the "all done?" check reads the
   * row under the UPDATE's row lock. Returns null (nothing written) when the
   * workout doesn't exist for this user, isn't a strength workout, or
   * `index` is out of range.
   */
  async setExerciseDone(
    userId: string,
    id: string,
    index: number,
    done: boolean,
  ): Promise<Workout | null> {
    if (!Number.isInteger(index) || index < 0) return null;
    const path = sql`array['exercises', ${String(index)}, 'done']::text[]`;
    // Every *other* exercise is already done (column refs in SET see the old row).
    const othersDone = sql`not exists (
      select 1
      from jsonb_array_elements(${workouts.structure} -> 'exercises') with ordinality as e(ex, ord)
      where e.ord <> ${index + 1}::bigint
        and (e.ex -> 'done') is distinct from 'true'::jsonb
    )`;
    const set = done
      ? {
          structure: sql`jsonb_set(${workouts.structure}, ${path}, 'true'::jsonb)`,
          done: sql`${workouts.done} or ${othersDone}`,
          completedAt: sql`case when ${workouts.done} or ${othersDone}
            then coalesce(${workouts.completedAt}, now()) else ${workouts.completedAt} end`,
        }
      : {
          structure: sql`${workouts.structure} #- ${path}`,
          done: false,
          completedAt: null,
        };
    const [row] = await db
      .update(workouts)
      .set(set)
      .where(
        and(
          eq(workouts.userId, userId),
          eq(workouts.id, id),
          sql`${workouts.structure} ->> 'kind' = 'strength'`,
          sql`jsonb_array_length(${workouts.structure} -> 'exercises') > ${index}::integer`,
        ),
      )
      .returning();
    return row ?? null;
  },

  /**
   * Record workout feedback (effort, actual duration and distance, pain,
   * note) on a
   * **done** workout. Every field may be null/false, so passing
   * `EMPTY_FEEDBACK` clears it. One UPDATE scoped by user, id and
   * `done = true`: returns null (nothing written) both when the workout isn't
   * this user's and when it isn't done, since neither case should reveal
   * which it was. Validate with `workout-feedback` before calling; the DB
   * additionally checks the effort and duration ranges.
   *
   * Un-marking a workout done (`setDone(false)`, or unticking an exercise
   * via `setExerciseDone`) deliberately keeps the feedback. Unticking one
   * exercise un-marks a whole strength workout, so wiping feedback there
   * would lose data on a mis-tap. Hidden feedback has no visible effect until
   * the workout is marked done again.
   */
  async setFeedback(
    userId: string,
    id: string,
    feedback: WorkoutFeedback,
  ): Promise<Workout | null> {
    const [row] = await db
      .update(workouts)
      .set({
        effort: feedback.effort,
        actualDurationMin: feedback.actualDurationMin,
        actualDistanceM: feedback.actualDistanceM,
        pain: feedback.pain,
        painLocation: feedback.pain ? normalizeNotes(feedback.painLocation) : null,
        feedbackNote: normalizeNotes(feedback.feedbackNote),
      })
      .where(and(eq(workouts.userId, userId), eq(workouts.id, id), eq(workouts.done, true)))
      .returning();
    return row ?? null;
  },

  async findById(userId: string, id: string, scope: WorkoutScope = {}): Promise<Workout | null> {
    const [row] = await db
      .select()
      .from(workouts)
      .where(matches(userId, id, scope))
      .limit(1);
    return row ?? null;
  },
};

export type WorkoutsRepo = typeof workoutsRepo;
