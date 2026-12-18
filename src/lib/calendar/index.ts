import { inArray } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { checkinsRepo, type DailyCheckin } from "@/lib/checkins-repo";
import { commentsRepo, type CommentSummary, type WorkoutComment } from "@/lib/comments";
import { coaching } from "@/lib/coaching";
import { displayName } from "@/lib/display-name";
import { plansRepo, type ApplyPreview, type ApplyResult } from "@/lib/plans-repo";
import { eventsRepo, type CalendarEvent } from "@/lib/events";
import { addDays, placeBeforeEvent, type EventPlacement } from "@/lib/plan-dates";
import { sameWeekdayIn, weeklyDates } from "@/lib/workout-copies";
import { withoutExerciseDone } from "@/lib/workout-structure";
import {
  workoutsRepo,
  type CreateWorkoutInput,
  type UpdateWorkoutPatch,
  type Workout,
  type WorkoutFields,
  type WorkoutScope,
} from "@/lib/workouts-repo";

import { isAssigned, type CalendarRole } from "./assigned";

export { isAssigned, type CalendarRole };
export type { CommentSummary, WorkoutComment };

/**
 * A viewer's resolved access to one calendar. Only `resolveCalendar` makes
 * these, so holding one proves the access check happened.
 */
export type CalendarScope = {
  /** The signed-in user. */
  viewerId: string;
  /** Whose calendar. */
  ownerId: string;
  access: CalendarRole;
};

/**
 * Resolve what `viewerId` may do with `ownerId`'s calendar, or null when
 * nothing: not their own and no active coaching relationship makes them the
 * owner's trainer. Callers turn null into "not found", never "forbidden", so
 * a user id can't be probed for whether it exists or has a trainer.
 */
export async function resolveCalendar(
  viewerId: string,
  ownerId: string,
): Promise<CalendarScope | null> {
  const access = await coaching.calendarAccess(viewerId, ownerId);
  if (!access) return null;
  return { viewerId, ownerId, access };
}

/**
 * The permission table of ADR 0001, encoded once:
 *
 * | Action                                  | Trainer | Student |
 * |-----------------------------------------|---------|---------|
 * | See calendar, workouts, stats           | yes     | yes     |
 * | Add workouts                            | yes     | yes     |
 * | Edit/delete workouts the trainer added  | yes     | yes     |
 * | Edit/delete workouts the student added  | no      | yes     |
 * | Apply a plan (adds assigned workouts)   | yes     | yes     |
 * | Repeat weekly / copy a week (adds them) | yes     | yes     |
 * | Mark done / tick exercises / feedback   | no      | yes     |
 * | Read and post workout comments          | yes     | yes     |
 * | Delete a workout comment                | own     | own     |
 * | Edit a workout comment                  | no      | no      |
 *
 * The owner's own writes are unscoped; a trainer's writes carry
 * `{ createdBy: viewerId }`, which `workoutsRepo` puts in the WHERE clause,
 * so a trainer editing or deleting a workout they didn't add matches no row.
 * The last line has no function here: marking done, ticking exercises and
 * feedback go straight to `workoutsRepo` with the signed-in user's own id,
 * so a trainer can't reach a student's row by construction.
 */
function writeScope(scope: CalendarScope): WorkoutScope {
  return scope.access === "trainer" ? { createdBy: scope.viewerId } : {};
}

export const calendarWorkouts = {
  /** Every workout in the range, whoever added it. */
  list(scope: CalendarScope, from: string, to: string): Promise<Workout[]> {
    return workoutsRepo.listByDateRange(scope.ownerId, from, to);
  },

  /** Add a workout to the calendar, recorded as added by the viewer. */
  create(scope: CalendarScope, input: Omit<CreateWorkoutInput, "createdBy">): Promise<Workout> {
    return workoutsRepo.create(scope.ownerId, { ...input, createdBy: scope.viewerId });
  },

  /** Null when the workout isn't on this calendar, or the viewer may not edit it. */
  update(scope: CalendarScope, id: string, patch: UpdateWorkoutPatch): Promise<Workout | null> {
    return workoutsRepo.update(scope.ownerId, id, patch, writeScope(scope));
  },

  /**
   * Move a workout to another day (drag and drop). Same rule as editing its
   * date: only the date changes, so its done state, workout feedback,
   * comments and Strava links go with it. Null when the workout isn't on this
   * calendar, or the viewer may not edit it. Validate `date` before calling.
   */
  move(scope: CalendarScope, id: string, date: string): Promise<Workout | null> {
    return workoutsRepo.update(scope.ownerId, id, { date }, writeScope(scope));
  },

  /** False when the workout isn't on this calendar, or the viewer may not delete it. */
  delete(scope: CalendarScope, id: string): Promise<boolean> {
    return workoutsRepo.delete(scope.ownerId, id, writeScope(scope));
  },

  /**
   * Add a workout plus `weeks` weekly copies of it ("repeat every week"),
   * all recorded as added by the viewer, in one insert. Returns the
   * workout itself (the first) and how many copies were made.
   */
  async createRepeated(
    scope: CalendarScope,
    input: Omit<CreateWorkoutInput, "createdBy">,
    weeks: number,
  ): Promise<{ workout: Workout; copies: number }> {
    const createdBy = scope.viewerId;
    const copy = { ...input, createdBy, structure: withoutExerciseDone(input.structure) };
    const [workout, ...copies] = await workoutsRepo.createMany(scope.ownerId, [
      { ...input, createdBy },
      ...weeklyDates(input.date, weeks).map((date) => ({ ...copy, date })),
    ]);
    return { workout, copies: copies.length };
  },

  /**
   * Save a workout and add `weeks` weekly copies of it, all or nothing. The
   * same rule as `update`: null (nothing written) when the workout isn't on
   * this calendar or the viewer may not edit it. Copies are the viewer's.
   */
  updateAndRepeat(
    scope: CalendarScope,
    id: string,
    fields: WorkoutFields,
    weeks: number,
  ): Promise<{ workout: Workout; copies: number } | null> {
    return workoutsRepo.updateAndRepeat(
      scope.ownerId,
      id,
      fields,
      weeks,
      scope.viewerId,
      writeScope(scope),
    );
  },

  /**
   * Copy every workout of the week starting `sourceMonday` onto each week
   * in `targetMondays`, same weekday, in one insert. "Add workouts" in
   * bulk: any workout the viewer can see is copied, whoever added it, and
   * every copy is recorded as added by the viewer, so a trainer's copies
   * are assigned workouts they can edit. A copy is a fresh planned workout
   * (exercise ticks cleared, never done, no feedback, no comments, no
   * Strava link). Returns how many were created.
   */
  async copyWeek(
    scope: CalendarScope,
    sourceMonday: string,
    targetMondays: readonly string[],
  ): Promise<number> {
    const source = await workoutsRepo.listByDateRange(
      scope.ownerId,
      sourceMonday,
      addDays(sourceMonday, 6),
    );
    const copies = targetMondays.flatMap((monday) =>
      source.map((w) => ({
        createdBy: scope.viewerId,
        date: sameWeekdayIn(w.date, monday),
        type: w.type,
        notes: w.notes,
        structure: withoutExerciseDone(w.structure),
      })),
    );
    return (await workoutsRepo.createMany(scope.ownerId, copies)).length;
  },

  /** Whether the viewer may edit or delete `workout` (for the UI; the repo enforces it). */
  canEdit(scope: CalendarScope, workout: Pick<Workout, "createdBy">): boolean {
    return scope.access === "owner" || workout.createdBy === scope.viewerId;
  },
};

/**
 * Workout comments, the comment rows of the table above. Owner and trainer
 * read and post on any workout of the calendar, including ones the trainer
 * can't edit; each deletes only their own (`author_id = viewer` in the
 * WHERE); nobody edits. `commentsRepo` scopes every statement to the
 * calendar's owner, so a workout or comment id from elsewhere matches nothing.
 */
export const calendarComments = {
  /** The workout's thread, oldest first; null when the workout isn't on this calendar. */
  list(scope: CalendarScope, workoutId: string): Promise<WorkoutComment[] | null> {
    return commentsRepo.list(scope, workoutId);
  },

  /** Post as the viewer; null when the workout isn't on this calendar. */
  post(scope: CalendarScope, workoutId: string, body: string): Promise<WorkoutComment | null> {
    return commentsRepo.post(scope, workoutId, body);
  },

  /** False unless the comment is the viewer's own, on this calendar. */
  delete(scope: CalendarScope, commentId: string): Promise<boolean> {
    return commentsRepo.delete(scope, commentId);
  },

  /** The viewer has seen the thread; false when the workout isn't on this calendar. */
  markRead(scope: CalendarScope, workoutId: string): Promise<boolean> {
    return commentsRepo.markRead(scope, workoutId);
  },

  /** Counts and the viewer's unread flags for the range, in one query. */
  summaries(
    scope: CalendarScope,
    from: string,
    to: string,
  ): Promise<Record<string, CommentSummary>> {
    return commentsRepo.summaries(scope, from, to);
  },
};

/**
 * Applying a plan is "add workouts" in bulk, so it follows the same row of
 * the table: the plan must be the viewer's own (`plansRepo` scopes it to
 * `viewerId`), the workouts land on `scope.ownerId`'s calendar, each
 * recorded as created by the viewer, and duplicates are matched against
 * the target calendar, not the viewer's.
 */
export const calendarPlans = {
  /** What applying the viewer's plan to this calendar would add and skip; null for a plan the viewer doesn't own. */
  preview(scope: CalendarScope, planId: string, startMonday: string): Promise<ApplyPreview | null> {
    return plansRepo.previewApply(scope.viewerId, planId, startMonday, scope.ownerId);
  },

  /** Stamp the viewer's plan onto this calendar; null (nothing written) for a plan the viewer doesn't own. */
  apply(scope: CalendarScope, planId: string, startMonday: string): Promise<ApplyResult | null> {
    return plansRepo.applyToCalendar(scope.viewerId, planId, startMonday, {
      targetUserId: scope.ownerId,
      createdBy: scope.viewerId,
    });
  },

  /**
   * What applying the viewer's plan to end on an event of this calendar
   * would add and skip: the plan's last week is the event's week, and plan
   * days after the event are left out. Null when the plan isn't the
   * viewer's, or the event isn't an upcoming one on this calendar (a
   * trainer can pick only their student's events, and only reads them).
   *
   * When the plan is longer than the time left it is "too-short" unless
   * `startThisWeek` accepts dropping its first weeks.
   */
  async previewForEvent(
    scope: CalendarScope,
    planId: string,
    eventId: string,
    options: EventApplyOptions,
  ): Promise<EventApplyPreview | null> {
    const placed = await placeOnEvent(scope, planId, eventId, options);
    if (!placed || placed.status === "too-short") return placed;
    const preview = await plansRepo.previewApply(
      scope.viewerId,
      planId,
      placed.placement.startMonday,
      scope.ownerId,
      placed.placement,
    );
    return preview && { ...placed, preview };
  },

  /** Like `previewForEvent`, but stamps the plan; nothing is written unless "applied". */
  async applyForEvent(
    scope: CalendarScope,
    planId: string,
    eventId: string,
    options: EventApplyOptions,
  ): Promise<EventApplyResult | null> {
    const placed = await placeOnEvent(scope, planId, eventId, options);
    if (!placed || placed.status === "too-short") return placed;
    const result = await plansRepo.applyToCalendar(
      scope.viewerId,
      planId,
      placed.placement.startMonday,
      { targetUserId: scope.ownerId, createdBy: scope.viewerId },
      placed.placement,
    );
    return result && { ...placed, status: "applied", result };
  },
};

export type EventApplyOptions = {
  /** The viewer's date; the event must be on it or later. */
  today: string;
  /** Accept dropping the plan's first weeks when it doesn't fit before the event. */
  startThisWeek?: boolean;
};

type EventPlaced = {
  event: CalendarEvent;
  /** The plan's length. */
  weeks: number;
  placement: EventPlacement;
};

export type EventApplyPreview =
  | (EventPlaced & { status: "too-short" })
  | (EventPlaced & { status: "ready"; preview: ApplyPreview });

export type EventApplyResult =
  | (EventPlaced & { status: "too-short" })
  | (EventPlaced & { status: "applied"; result: ApplyResult });

/** Load the event (on this calendar) and the plan (the viewer's), and place one before the other. */
async function placeOnEvent(
  scope: CalendarScope,
  planId: string,
  eventId: string,
  { today, startThisWeek = false }: EventApplyOptions,
): Promise<(EventPlaced & { status: "too-short" }) | (EventPlaced & { status: "ready" }) | null> {
  const [event, plan] = await Promise.all([
    eventsRepo.find(scope.ownerId, eventId),
    plansRepo.findById(scope.viewerId, planId),
  ]);
  if (!event || !plan || event.date < today) return null;
  const placement = placeBeforeEvent(event.date, plan.weeks, today);
  const placed = { event, weeks: plan.weeks, placement };
  return placement.weeksShort > 0 && !startThisWeek
    ? { ...placed, status: "too-short" }
    : { ...placed, status: "ready" };
}

/**
 * Check-ins seen through a calendar scope. The owner reads their own rows;
 * a trainer reads through the coaching relationship, which masks body
 * weight in SQL unless the student shares it (`checkinsRepo.listForTrainer`).
 */
export const calendarCheckins = {
  list(scope: CalendarScope, from: string, to: string): Promise<DailyCheckin[]> {
    return scope.access === "trainer"
      ? checkinsRepo.listForTrainer(scope.viewerId, scope.ownerId, from, to)
      : checkinsRepo.listByDateRange(scope.ownerId, from, to);
  },

  /** Whether the viewer may see body weight on this calendar: always for the owner. */
  weightVisible(scope: CalendarScope): Promise<boolean> {
    return scope.access === "trainer"
      ? coaching.weightSharedWith(scope.viewerId, scope.ownerId)
      : Promise.resolve(true);
  },
};

/**
 * Display names of the users who added the assigned workouts among
 * `workouts`, keyed by user id, for the "from {trainer}" marker. The
 * calendar's owner is never looked up.
 */
export async function creatorsOf(
  workouts: readonly Pick<Workout, "userId" | "createdBy">[],
): Promise<Record<string, string>> {
  const ids = [...new Set(workouts.filter(isAssigned).map((w) => w.createdBy as string))];
  if (ids.length === 0) return {};
  const rows = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(inArray(users.id, ids));
  return Object.fromEntries(rows.map((u) => [u.id, displayName(u)]));
}

/** The user whose calendar a scope points at, for headings and banners. */
export async function calendarOwner(
  ownerId: string,
): Promise<{ id: string; name: string | null; email: string | null } | null> {
  const [row] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(inArray(users.id, [ownerId]))
    .limit(1);
  return row ?? null;
}
