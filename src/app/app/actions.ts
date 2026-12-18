"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { auth } from "@/auth";
import type { DailyCheckin, Workout } from "@/db/schema";
import {
  calendarComments,
  calendarWorkouts,
  type CalendarScope,
  type WorkoutComment,
} from "@/lib/calendar";
import { parseCheckinForm, type CheckinFormError } from "@/lib/checkin-form";
import { checkinsRepo } from "@/lib/checkins-repo";
import { parseCommentBody } from "@/lib/comments/body";
import { calendarEvents } from "@/lib/events";
import { parseEventForm, type EventFormError } from "@/lib/events/form";
import { getToday } from "@/lib/today/server";
import { copyWeekTargets, repeatWeeks } from "@/lib/workout-copies";
import { parseFeedbackForm, type FeedbackFieldErrors } from "@/lib/workout-feedback";
import { parseWorkoutForm, type WorkoutFormError } from "@/lib/workout-form";
import { parseMoveRequest } from "@/lib/workout-move";
import { WORKOUT_TYPES } from "@/lib/workout-types";
import { workoutsRepo } from "@/lib/workouts-repo";
import { resolveTarget } from "./resolve-target";
import { revalidateCalendar } from "./revalidate-calendar";

const createWorkoutSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date"),
  type: z.enum(WORKOUT_TYPES, { message: "Pick a workout type" }),
  notes: z.string().trim().max(2000, "Notes are too long").optional(),
});

const updateWorkoutSchema = createWorkoutSchema.extend({
  workoutId: z.uuid(),
});

export type CreateWorkoutState =
  | { status: "idle" }
  | WorkoutFormError
  | {
      status: "success";
      workoutId: string;
      /** Weekly copies made by "Repeat every week until". */
      copies?: number;
    };

/**
 * The optional "Repeat every week until" field: how many weekly copies to
 * make after a workout on `date` (0 when it's empty), or the form error.
 */
function parseRepeat(
  raw: FormDataEntryValue | null,
  date: string,
): { ok: true; weeks: number } | { ok: false; error: WorkoutFormError } {
  if (raw === null || raw === "") return { ok: true, weeks: 0 };
  const checked = repeatWeeks(date, typeof raw === "string" ? raw : "");
  if (checked.ok) return checked;
  return {
    ok: false,
    error: {
      status: "error",
      message: "Please fix the highlighted fields.",
      fieldErrors: { repeatUntil: checked.message },
    },
  };
}

export async function createWorkout(
  _prev: CreateWorkoutState,
  formData: FormData,
): Promise<CreateWorkoutState> {
  const session = await auth();
  if (!session?.user?.id) {
    return { status: "error", message: "You must be signed in." };
  }

  const parsed = parseWorkoutForm(
    createWorkoutSchema,
    {
      date: formData.get("date"),
      type: formData.get("type"),
      notes: formData.get("notes") ?? undefined,
    },
    formData.get("structure"),
  );
  if (!parsed.ok) return parsed.error;

  const repeat = parseRepeat(formData.get("repeatUntil"), parsed.data.date);
  if (!repeat.ok) return repeat.error;

  const scope = await resolveTarget(session.user.id, formData.get("owner"));
  if (!scope) return { status: "error", message: "Calendar not found." };

  if (repeat.weeks > 0) {
    // The workout and its copies in one insert: all or nothing.
    const { workout, copies } = await calendarWorkouts.createRepeated(
      scope,
      parsed.data,
      repeat.weeks,
    );
    revalidateCalendar(scope);
    return { status: "success", workoutId: workout.id, copies };
  }

  const workout = await calendarWorkouts.create(scope, parsed.data);
  revalidateCalendar(scope);
  return { status: "success", workoutId: workout.id };
}

const setDoneSchema = z.object({
  workoutId: z.uuid(),
  done: z.boolean(),
});

export type SetDoneResult = { ok: true; done: boolean } | { ok: false; message: string };

/**
 * Owner-only: like `setExerciseDone` and `saveWorkoutFeedback`, this takes
 * no calendar owner and queries by the signed-in user's own id, so a trainer
 * can't mark a student's workout done (ADR 0001).
 */
export async function setWorkoutDone(workoutId: string, done: boolean): Promise<SetDoneResult> {
  const session = await auth();
  if (!session?.user?.id) {
    return { ok: false, message: "You must be signed in." };
  }

  const parsed = setDoneSchema.safeParse({ workoutId, done });
  if (!parsed.success) {
    return { ok: false, message: "Invalid request." };
  }

  const updated = await workoutsRepo.setDone(
    session.user.id,
    parsed.data.workoutId,
    parsed.data.done,
  );
  if (!updated) {
    return { ok: false, message: "Workout not found." };
  }

  revalidatePath("/app");
  return { ok: true, done: updated.done };
}

const setExerciseDoneSchema = z.object({
  workoutId: z.uuid(),
  exerciseIndex: z.number().int().nonnegative(),
  done: z.boolean(),
});

export type SetExerciseDoneResult = { ok: true; workout: Workout } | { ok: false; message: string };

/**
 * Tick one exercise of a strength workout off (or back on). Ticking the last
 * one marks the workout done; unticking any marks it not done.
 */
export async function setExerciseDone(
  workoutId: string,
  exerciseIndex: number,
  done: boolean,
): Promise<SetExerciseDoneResult> {
  const session = await auth();
  if (!session?.user?.id) {
    return { ok: false, message: "You must be signed in." };
  }

  const parsed = setExerciseDoneSchema.safeParse({ workoutId, exerciseIndex, done });
  if (!parsed.success) {
    return { ok: false, message: "Invalid request." };
  }

  const updated = await workoutsRepo.setExerciseDone(
    session.user.id,
    parsed.data.workoutId,
    parsed.data.exerciseIndex,
    parsed.data.done,
  );
  if (!updated) {
    return { ok: false, message: "Exercise not found." };
  }

  revalidatePath("/app");
  return { ok: true, workout: updated };
}

/**
 * Same state shape as create so the dialog can use either action. Reads only
 * the workout's own fields: the feedback section lives in the same form (via
 * a per-button `formAction`), so its fields arrive here too and are ignored.
 */
export async function updateWorkout(
  _prev: CreateWorkoutState,
  formData: FormData,
): Promise<CreateWorkoutState> {
  const session = await auth();
  if (!session?.user?.id) {
    return { status: "error", message: "You must be signed in." };
  }

  const parsed = parseWorkoutForm(
    updateWorkoutSchema,
    {
      workoutId: formData.get("workoutId"),
      date: formData.get("date"),
      type: formData.get("type"),
      notes: formData.get("notes") ?? undefined,
    },
    formData.get("structure"),
  );
  if (!parsed.ok) return parsed.error;

  const repeat = parseRepeat(formData.get("repeatUntil"), parsed.data.date);
  if (!repeat.ok) return repeat.error;

  const scope = await resolveTarget(session.user.id, formData.get("owner"));
  if (!scope) return { status: "error", message: "Workout not found." };

  const { workoutId, ...patch } = parsed.data;
  if (repeat.weeks > 0) {
    // The save and the copies in one batch, matched like the update: a
    // trainer repeats only workouts they added, and a miss writes nothing.
    const saved = await calendarWorkouts.updateAndRepeat(
      scope,
      workoutId,
      { ...patch, notes: patch.notes ?? null },
      repeat.weeks,
    );
    if (!saved) return { status: "error", message: "Workout not found." };
    revalidateCalendar(scope);
    return { status: "success", workoutId: saved.workout.id, copies: saved.copies };
  }

  // A trainer's update matches only workouts they added (WHERE created_by).
  const updated = await calendarWorkouts.update(scope, workoutId, {
    ...patch,
    notes: patch.notes ?? null,
  });
  if (!updated) {
    return { status: "error", message: "Workout not found." };
  }

  revalidateCalendar(scope);
  return { status: "success", workoutId: updated.id };
}

const copyWeekSchema = z.object({
  sourceMonday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  targetMonday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  weeks: z.number().int(),
});

export type CopyWeekResult = { ok: true; created: number } | { ok: false; message: string };

/**
 * Copy every workout of the Monday–Sunday week starting `sourceMonday` to
 * the week starting `targetMonday` and the `weeks - 1` weeks after it (at
 * most `COPY_WEEK_MAX_WEEKS`), all or nothing. `ownerId` names a student's
 * calendar; omitted, it's the viewer's own. Copies are planned workouts
 * added by the viewer, so a trainer's copies are assigned workouts.
 */
export async function copyWeek(
  sourceMonday: string,
  targetMonday: string,
  weeks: number,
  ownerId?: string,
): Promise<CopyWeekResult> {
  const session = await auth();
  if (!session?.user?.id) {
    return { ok: false, message: "You must be signed in." };
  }

  const parsed = copyWeekSchema.safeParse({ sourceMonday, targetMonday, weeks });
  if (!parsed.success) return { ok: false, message: "Invalid request." };
  const targets = copyWeekTargets(
    parsed.data.sourceMonday,
    parsed.data.targetMonday,
    parsed.data.weeks,
  );
  if (!targets.ok) return { ok: false, message: targets.message };

  const scope = await resolveTarget(session.user.id, ownerId);
  if (!scope) return { ok: false, message: "Calendar not found." };

  const created = await calendarWorkouts.copyWeek(
    scope,
    parsed.data.sourceMonday,
    targets.targetMondays,
  );
  if (created === 0) return { ok: false, message: "There are no workouts in that week." };

  revalidateCalendar(scope);
  return { ok: true, created };
}

export type DeleteWorkoutResult = { ok: true } | { ok: false; message: string };

/** `ownerId` names a student's calendar; omitted, it's the viewer's own. */
export async function deleteWorkout(
  workoutId: string,
  ownerId?: string,
): Promise<DeleteWorkoutResult> {
  const session = await auth();
  if (!session?.user?.id) {
    return { ok: false, message: "You must be signed in." };
  }

  const parsed = z.uuid().safeParse(workoutId);
  if (!parsed.success) {
    return { ok: false, message: "Invalid request." };
  }

  const scope = await resolveTarget(session.user.id, ownerId);
  if (!scope) return { ok: false, message: "Workout not found." };

  // A trainer's delete matches only workouts they added (WHERE created_by).
  const deleted = await calendarWorkouts.delete(scope, parsed.data);
  if (!deleted) {
    return { ok: false, message: "Workout not found." };
  }

  revalidateCalendar(scope);
  return { ok: true };
}

export type MoveWorkoutResult = { ok: true; workout: Workout } | { ok: false; message: string };

/**
 * Move a workout to another day (dragging its card in the calendar). The
 * same rule as changing the date in `updateWorkout`: the owner moves any
 * workout, a trainer only the assigned workouts they added (WHERE
 * created_by). Only the date changes. `ownerId` names a student's calendar;
 * omitted, it's the viewer's own.
 */
export async function moveWorkout(
  workoutId: string,
  date: string,
  ownerId?: string,
): Promise<MoveWorkoutResult> {
  const session = await auth();
  if (!session?.user?.id) {
    return { ok: false, message: "You must be signed in." };
  }

  const parsed = parseMoveRequest(workoutId, date);
  if (!parsed) return { ok: false, message: "Invalid request." };

  const scope = await resolveTarget(session.user.id, ownerId);
  if (!scope) return { ok: false, message: "Workout not found." };

  const moved = await calendarWorkouts.move(scope, parsed.workoutId, parsed.date);
  if (!moved) return { ok: false, message: "Workout not found." };

  revalidateCalendar(scope);
  return { ok: true, workout: moved };
}

// ---------------------------------------------------------------------------
// Daily check-ins
// ---------------------------------------------------------------------------

const checkinDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export type SaveCheckinState =
  { status: "idle" } | CheckinFormError | { status: "success"; checkin: DailyCheckin };

/** Record or replace the check-in for the submitted date (today or earlier). */
export async function saveCheckin(
  _prev: SaveCheckinState,
  formData: FormData,
): Promise<SaveCheckinState> {
  const session = await auth();
  if (!session?.user?.id) {
    return { status: "error", message: "You must be signed in." };
  }

  const parsed = parseCheckinForm({
    date: formData.get("date"),
    weightKg: formData.get("weightKg"),
    sleep: formData.get("sleep"),
    energy: formData.get("energy"),
    soreness: formData.get("soreness"),
  });
  if (!parsed.ok) return parsed.error;

  // "Today" in the user's timezone: a check-in is a report, not a plan.
  const today = await getToday();
  if (parsed.data.date > today) {
    return {
      status: "error",
      message: "Please fix the highlighted fields.",
      fieldErrors: { date: "You can't check in for a day that hasn't happened yet." },
    };
  }

  const checkin = await checkinsRepo.upsert(session.user.id, parsed.data.date, parsed.data.values);
  revalidatePath("/app");
  revalidatePath("/app/stats");
  return { status: "success", checkin };
}

export type GetCheckinResult =
  { ok: true; checkin: DailyCheckin | null } | { ok: false; message: string };

/** The signed-in user's check-in for a day, for the dialog's date picker. */
export async function getCheckin(date: string): Promise<GetCheckinResult> {
  const session = await auth();
  if (!session?.user?.id) {
    return { ok: false, message: "You must be signed in." };
  }
  const parsed = checkinDateSchema.safeParse(date);
  if (!parsed.success) {
    return { ok: false, message: "Invalid date." };
  }
  return { ok: true, checkin: await checkinsRepo.get(session.user.id, parsed.data) };
}

export type DeleteCheckinResult = { ok: true } | { ok: false; message: string };

export async function deleteCheckin(date: string): Promise<DeleteCheckinResult> {
  const session = await auth();
  if (!session?.user?.id) {
    return { ok: false, message: "You must be signed in." };
  }
  const parsed = checkinDateSchema.safeParse(date);
  if (!parsed.success) {
    return { ok: false, message: "Invalid date." };
  }
  const deleted = await checkinsRepo.delete(session.user.id, parsed.data);
  if (!deleted) {
    return { ok: false, message: "No check-in on that day." };
  }
  revalidatePath("/app");
  revalidatePath("/app/stats");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Workout feedback
// ---------------------------------------------------------------------------

export type SaveFeedbackState =
  | { status: "idle" }
  | { status: "error"; message: string; fieldErrors?: FeedbackFieldErrors }
  | { status: "success"; workout: Workout };

/**
 * Save workout feedback (effort, duration, pain, note) on a done workout.
 * Every field is optional, so an empty submit clears it.
 */
export async function saveWorkoutFeedback(
  _prev: SaveFeedbackState,
  formData: FormData,
): Promise<SaveFeedbackState> {
  const session = await auth();
  if (!session?.user?.id) {
    return { status: "error", message: "You must be signed in." };
  }

  const id = z.uuid().safeParse(formData.get("workoutId"));
  if (!id.success) {
    return { status: "error", message: "Invalid request." };
  }
  const parsed = parseFeedbackForm(formData);
  if (!parsed.ok) {
    return { status: "error", message: parsed.message, fieldErrors: parsed.fieldErrors };
  }

  const updated = await workoutsRepo.setFeedback(session.user.id, id.data, parsed.data);
  if (!updated) {
    return { status: "error", message: "Mark the workout as done first." };
  }

  revalidatePath("/app");
  revalidatePath("/app/stats");
  return { status: "success", workout: updated };
}

// ---------------------------------------------------------------------------
// Workout comments
// ---------------------------------------------------------------------------

export type PostCommentResult =
  { ok: true; comment: WorkoutComment } | { ok: false; message: string };

/** Post a comment as the signed-in user on a workout of a calendar they can see. */
export async function postWorkoutComment(
  workoutId: string,
  ownerId: string | undefined,
  body: string,
): Promise<PostCommentResult> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, message: "You must be signed in." };
  const id = z.uuid().safeParse(workoutId);
  if (!id.success) return { ok: false, message: "Invalid request." };
  const parsed = parseCommentBody(body);
  if (!parsed.ok) return { ok: false, message: parsed.message };

  const scope = await resolveTarget(session.user.id, ownerId);
  if (!scope) return { ok: false, message: "Workout not found." };
  const comment = await calendarComments.post(scope, id.data, parsed.body);
  if (!comment) return { ok: false, message: "Workout not found." };
  revalidateCalendar(scope);
  return { ok: true, comment };
}

export type DeleteCommentResult = { ok: true } | { ok: false; message: string };

/** Delete one of the signed-in user's own comments; anyone else's is "not found". */
export async function deleteWorkoutComment(
  commentId: string,
  ownerId: string | undefined,
): Promise<DeleteCommentResult> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, message: "You must be signed in." };
  const id = z.uuid().safeParse(commentId);
  if (!id.success) return { ok: false, message: "Invalid request." };

  const scope = await resolveTarget(session.user.id, ownerId);
  if (!scope) return { ok: false, message: "Comment not found." };
  // `author_id = viewer` is in the delete's WHERE clause.
  if (!(await calendarComments.delete(scope, id.data))) {
    return { ok: false, message: "Comment not found." };
  }
  revalidateCalendar(scope);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

export type SaveEventState =
  { status: "idle" } | EventFormError | { status: "success"; eventId: string };

/**
 * Owner-only, like marking a workout done: these take no calendar owner and
 * act on the signed-in user's own calendar, so a trainer can't add, edit or
 * delete a student's events (`calendarEvents` refuses a trainer scope too).
 */
function ownCalendar(userId: string): CalendarScope {
  return { viewerId: userId, ownerId: userId, access: "owner" };
}

/** Refresh the owner's calendar, their trainer's view of it, and the Students list. */
function revalidateEvents(userId: string): void {
  revalidatePath("/app");
  revalidatePath("/app/students");
  revalidatePath(`/app/students/${userId}`);
}

function eventFormInput(formData: FormData) {
  return {
    date: formData.get("date"),
    name: formData.get("name"),
    kind: formData.get("kind"),
    distanceKm: formData.get("distanceKm"),
    notes: formData.get("notes"),
  };
}

/** Add an event to the signed-in user's own calendar. */
export async function createEvent(
  _prev: SaveEventState,
  formData: FormData,
): Promise<SaveEventState> {
  const session = await auth();
  if (!session?.user?.id) return { status: "error", message: "You must be signed in." };

  const parsed = parseEventForm(eventFormInput(formData));
  if (!parsed.ok) return parsed.error;

  const event = await calendarEvents.create(ownCalendar(session.user.id), parsed.data);
  if (!event) return { status: "error", message: "Calendar not found." };
  revalidateEvents(session.user.id);
  return { status: "success", eventId: event.id };
}

/** Save an event of the signed-in user's own; anyone else's is "not found". */
export async function updateEvent(
  _prev: SaveEventState,
  formData: FormData,
): Promise<SaveEventState> {
  const session = await auth();
  if (!session?.user?.id) return { status: "error", message: "You must be signed in." };

  const id = z.uuid().safeParse(formData.get("eventId"));
  if (!id.success) return { status: "error", message: "Invalid request." };
  const parsed = parseEventForm(eventFormInput(formData));
  if (!parsed.ok) return parsed.error;

  const event = await calendarEvents.update(ownCalendar(session.user.id), id.data, parsed.data);
  if (!event) return { status: "error", message: "Event not found." };
  revalidateEvents(session.user.id);
  return { status: "success", eventId: event.id };
}

export type DeleteEventResult = { ok: true } | { ok: false; message: string };

/** Delete an event of the signed-in user's own; anyone else's is "not found". */
export async function deleteEvent(eventId: string): Promise<DeleteEventResult> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, message: "You must be signed in." };
  const id = z.uuid().safeParse(eventId);
  if (!id.success) return { ok: false, message: "Invalid request." };

  if (!(await calendarEvents.delete(ownCalendar(session.user.id), id.data))) {
    return { ok: false, message: "Event not found." };
  }
  revalidateEvents(session.user.id);
  return { ok: true };
}
