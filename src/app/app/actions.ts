"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { auth } from "@/auth";
import type { DailyCheckin, Workout } from "@/db/schema";
import {
  calendarComments,
  calendarWorkouts,
  resolveCalendar,
  type CalendarScope,
  type WorkoutComment,
} from "@/lib/calendar";
import { parseCheckinForm, type CheckinFormError } from "@/lib/checkin-form";
import { checkinsRepo } from "@/lib/checkins-repo";
import { parseCommentBody } from "@/lib/comments/body";
import { getToday } from "@/lib/today/server";
import { parseFeedbackForm, type FeedbackFieldErrors } from "@/lib/workout-feedback";
import { parseWorkoutForm, type WorkoutFormError } from "@/lib/workout-form";
import { WORKOUT_TYPES } from "@/lib/workout-types";
import { workoutsRepo } from "@/lib/workouts-repo";
import { revalidateCalendar } from "./revalidate-calendar";

const createWorkoutSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date"),
  type: z.enum(WORKOUT_TYPES, { message: "Pick a workout type" }),
  notes: z.string().trim().max(2000, "Notes are too long").optional(),
});

const updateWorkoutSchema = createWorkoutSchema.extend({
  workoutId: z.uuid(),
});

/** User ids are text (uuids and the e2e ids); bound the length, nothing else. */
const ownerIdSchema = z.string().min(1).max(255);

/**
 * The calendar a workout action targets: the viewer's own unless the form
 * (or argument) names another owner, in which case the viewer must be that
 * owner's trainer. Null means "not found", never "forbidden" (ADR 0001).
 */
async function resolveTarget(
  viewerId: string,
  owner: FormDataEntryValue | string | null | undefined,
): Promise<CalendarScope | null> {
  if (owner === null || owner === undefined || owner === "") {
    return { viewerId, ownerId: viewerId, access: "owner" };
  }
  const parsed = ownerIdSchema.safeParse(owner);
  if (!parsed.success) return null;
  return resolveCalendar(viewerId, parsed.data);
}

export type CreateWorkoutState =
  { status: "idle" } | WorkoutFormError | { status: "success"; workoutId: string };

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

  const scope = await resolveTarget(session.user.id, formData.get("owner"));
  if (!scope) return { status: "error", message: "Calendar not found." };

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

  const scope = await resolveTarget(session.user.id, formData.get("owner"));
  if (!scope) return { status: "error", message: "Workout not found." };

  const { workoutId, ...patch } = parsed.data;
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

export type CommentsResult =
  { ok: true; comments: WorkoutComment[] } | { ok: false; message: string };

/**
 * The thread of a workout on the viewer's own calendar or, with `ownerId`, a
 * student's, and mark it read. `hadUnread` is the card's unread flag: only
 * then is the calendar refreshed to clear the dot.
 */
export async function openWorkoutComments(
  workoutId: string,
  ownerId: string | undefined,
  hadUnread: boolean,
): Promise<CommentsResult> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, message: "You must be signed in." };
  const id = z.uuid().safeParse(workoutId);
  if (!id.success) return { ok: false, message: "Invalid request." };

  const scope = await resolveTarget(session.user.id, ownerId);
  if (!scope) return { ok: false, message: "Workout not found." };
  const comments = await calendarComments.list(scope, id.data);
  if (!comments) return { ok: false, message: "Workout not found." };
  await calendarComments.markRead(scope, id.data);
  if (hadUnread === true) revalidateCalendar(scope);
  return { ok: true, comments };
}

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
