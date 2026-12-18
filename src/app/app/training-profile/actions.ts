"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { trainingProfilesRepo } from "@/lib/training-profile";
import { validateProfile } from "@/lib/training-profile/form";

const NOT_SIGNED_IN = "You must be signed in.";

async function currentUserId(): Promise<string | null> {
  const session = await auth();
  return session?.user?.id ?? null;
}

export type SaveProfileState =
  { ok: true } | { ok: false; message: string; fieldErrors?: Record<string, string> };

/**
 * Save the signed-in user's training profile and mark the questionnaire
 * done. Owner-only by construction: it only ever writes the caller's own
 * row. The client navigates on success.
 */
export async function saveTrainingProfile(input: unknown): Promise<SaveProfileState> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, message: NOT_SIGNED_IN };

  const validated = validateProfile(input);
  if (!validated.ok) {
    return {
      ok: false,
      message: "Please fix the highlighted fields.",
      fieldErrors: validated.fieldErrors,
    };
  }

  const result = await trainingProfilesRepo.save(userId, validated.profile);
  if (!result.ok) {
    return {
      ok: false,
      message: "That event is gone. Pick another one.",
      fieldErrors: { "goal.eventId": "Pick one of your events" },
    };
  }

  // The calendar's reminder, Settings, and the trainer's view of this student.
  revalidatePath("/app", "layout");
  return { ok: true };
}

/** Skip the questionnaire for now; the calendar reminds the user instead. */
export async function skipTrainingProfile(): Promise<{ ok: boolean }> {
  const userId = await currentUserId();
  if (!userId) return { ok: false };
  await trainingProfilesRepo.skip(userId);
  revalidatePath("/app");
  return { ok: true };
}

/** Close the calendar's "Tell us about your training" reminder for good. */
export async function dismissProfileReminder(): Promise<{ ok: boolean }> {
  const userId = await currentUserId();
  if (!userId) return { ok: false };
  await trainingProfilesRepo.dismissReminder(userId);
  revalidatePath("/app");
  return { ok: true };
}
