"use server";

import { z } from "zod";
import { auth } from "@/auth";
import type { Workout } from "@/db/schema";
import { resolveCalendar, type CalendarScope } from "@/lib/calendar";
import { isStravaEnabled, stravaSuggestions } from "@/lib/strava";
import { parseFeedbackForm, type FeedbackFieldErrors } from "@/lib/workout-feedback";
import { WORKOUT_TYPES } from "@/lib/workout-types";
import { revalidateCalendar } from "./revalidate-calendar";

/**
 * Strava suggestions on the signed-in user's own calendar. Strava data is
 * the owner's alone: these take no calendar owner, resolve the viewer's own
 * calendar, and the repo puts "viewer is the owner" in its SQL.
 */

const NOT_SIGNED_IN = "You must be signed in.";
const NOT_AVAILABLE = "Strava isn't available.";

/** Strava's activity ids are positive integers well inside 2^53. */
const activityIdSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

/** The viewer's own calendar scope, or why there is none. */
async function ownCalendar(): Promise<
  { ok: true; scope: CalendarScope } | { ok: false; message: string }
> {
  if (!isStravaEnabled()) return { ok: false, message: NOT_AVAILABLE };
  const session = await auth();
  const viewerId = session?.user?.id;
  if (!viewerId) return { ok: false, message: NOT_SIGNED_IN };
  const scope = await resolveCalendar(viewerId, viewerId);
  if (!scope) return { ok: false, message: "Calendar not found." };
  return { ok: true, scope };
}

export type ConfirmStravaResult = { ok: true; workout: Workout } | { ok: false; message: string };

/**
 * "Use this": confirm a Strava activity as one of the viewer's workouts. It
 * is marked done and takes the activity's moving time and distance as
 * feedback, unless the viewer already entered those.
 */
export async function confirmStravaActivity(
  workoutId: string,
  activityId: number,
): Promise<ConfirmStravaResult> {
  const own = await ownCalendar();
  if (!own.ok) return own;
  const workout = z.uuid().safeParse(workoutId);
  const activity = activityIdSchema.safeParse(activityId);
  if (!workout.success || !activity.success) return { ok: false, message: "Invalid request." };

  const updated = await stravaSuggestions.use(own.scope, workout.data, activity.data);
  if (!updated) return { ok: false, message: "That Strava activity is no longer available." };
  revalidateCalendar(own.scope);
  return { ok: true, workout: updated };
}

const addSchema = z.object({
  activityId: z.coerce.number().pipe(activityIdSchema),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date"),
  type: z.enum(WORKOUT_TYPES, { message: "Pick a workout type" }),
});

export type AddStravaWorkoutState =
  | { status: "idle" }
  | {
      status: "error";
      message: string;
      fieldErrors?: FeedbackFieldErrors & { date?: string; type?: string };
    }
  | { status: "success"; workout: Workout };

/** "Add as done workout": a Strava activity that matched no workout becomes one, done. */
export async function addStravaActivityAsWorkout(
  _prev: AddStravaWorkoutState,
  formData: FormData,
): Promise<AddStravaWorkoutState> {
  const own = await ownCalendar();
  if (!own.ok) return { status: "error", message: own.message };

  const parsed = addSchema.safeParse({
    activityId: formData.get("activityId"),
    date: formData.get("date"),
    type: formData.get("type"),
  });
  const feedback = parseFeedbackForm(formData);
  if (!parsed.success || !feedback.ok) {
    const flat = parsed.success ? null : z.flattenError(parsed.error).fieldErrors;
    if (flat?.activityId) return { status: "error", message: "Invalid request." };
    return {
      status: "error",
      message: "Please fix the highlighted fields.",
      fieldErrors: {
        ...(feedback.ok ? {} : feedback.fieldErrors),
        ...(flat?.date && { date: flat.date[0] }),
        ...(flat?.type && { type: flat.type[0] }),
      },
    };
  }

  const workout = await stravaSuggestions.addAsWorkout(own.scope, parsed.data.activityId, {
    date: parsed.data.date,
    type: parsed.data.type,
    feedback: feedback.data,
  });
  if (!workout) {
    return { status: "error", message: "That Strava activity is no longer available." };
  }
  revalidateCalendar(own.scope);
  return { status: "success", workout };
}
