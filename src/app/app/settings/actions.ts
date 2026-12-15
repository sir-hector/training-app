"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { auth } from "@/auth";
import { appOrigin } from "@/lib/app-origin";
import { calendarFeedsRepo } from "@/lib/calendar-feed";
import { coaching } from "@/lib/coaching";
import { requestErrorMessage } from "@/lib/coaching/messages";

const NOT_SIGNED_IN = "You must be signed in.";

async function currentUserId(): Promise<string | null> {
  const session = await auth();
  return session?.user?.id ?? null;
}

export type InviteLinkResult =
  { ok: true; url: string; expiresAt: string } | { ok: false; message: string };

/** A new single-use invite link for the signed-in user, as a trainer. */
export async function createInviteLink(): Promise<InviteLinkResult> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, message: NOT_SIGNED_IN };

  const origin = appOrigin();
  const { token, expiresAt } = await coaching.createInvite(userId);
  return { ok: true, url: `${origin}/invite/${token}`, expiresAt: expiresAt.toISOString() };
}

export type ActionResult = { ok: true } | { ok: false; message: string };

/** End a coaching relationship the signed-in user is on either side of. */
export async function endCoaching(relationshipId: string): Promise<ActionResult> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, message: NOT_SIGNED_IN };

  const parsed = z.uuid().safeParse(relationshipId);
  if (!parsed.success) return { ok: false, message: "Invalid request." };

  const ended = await coaching.endRelationship(userId, parsed.data);
  if (!ended) return { ok: false, message: "This coaching has already ended." };

  // Settings, students and the Students link in every header.
  revalidatePath("/app", "layout");
  return { ok: true };
}

export type RequestTrainerState = { status: "idle" } | { status: "error"; message: string };

const requestSchema = z.object({ email: z.email().max(254) });

/**
 * Send a coaching request to an email address. On success the page
 * revalidates and shows the pending request; the sender is never told
 * whether that address has an account.
 */
export async function sendCoachingRequest(
  _prev: RequestTrainerState,
  formData: FormData,
): Promise<RequestTrainerState> {
  const userId = await currentUserId();
  if (!userId) return { status: "error", message: NOT_SIGNED_IN };

  const parsed = requestSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) return { status: "error", message: "Enter a valid email address." };

  const result = await coaching.requestTrainer(userId, parsed.data.email);
  if (!result.ok) return { status: "error", message: requestErrorMessage(result.reason) };

  // Settings, and the Students badge in every header.
  revalidatePath("/app", "layout");
  return { status: "idle" };
}

/** Withdraw the signed-in user's pending coaching request. */
export async function cancelCoachingRequest(requestId: string): Promise<ActionResult> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, message: NOT_SIGNED_IN };

  const parsed = z.uuid().safeParse(requestId);
  if (!parsed.success) return { ok: false, message: "Invalid request." };

  const cancelled = await coaching.cancelRequest(userId, parsed.data);
  if (!cancelled) return { ok: false, message: "This request is no longer pending." };

  revalidatePath("/app", "layout");
  return { ok: true };
}

/**
 * Let (or stop letting) the signed-in user's trainer see their body weight.
 * Student-only by construction: the module scopes the UPDATE to the student
 * of an active relationship.
 */
export async function setShareWeight(
  relationshipId: string,
  value: boolean,
): Promise<ActionResult> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, message: NOT_SIGNED_IN };

  const parsed = z
    .object({ id: z.uuid(), value: z.boolean() })
    .safeParse({ id: relationshipId, value });
  if (!parsed.success) return { ok: false, message: "Invalid request." };

  const result = await coaching.setShareWeight(userId, parsed.data.id, parsed.data.value);
  if (!result.ok) return { ok: false, message: "This coaching has ended." };

  // Settings, and the trainer's view of this student's stats.
  revalidatePath("/app", "layout");
  return { ok: true };
}

export type CalendarFeedResult = { ok: true; url: string } | { ok: false; message: string };

/** The feed URL for a token. Shown to the user once; the database only keeps its hash. */
function feedUrl(token: string): string {
  return `${appOrigin()}/api/calendar/${token}`;
}

/** Turn on the signed-in user's calendar feed and return its URL, once. */
export async function createCalendarFeed(): Promise<CalendarFeedResult> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, message: NOT_SIGNED_IN };

  const token = await calendarFeedsRepo.create(userId);
  if (!token) return { ok: false, message: "You already have a calendar link. Reset it instead." };

  revalidatePath("/app/settings");
  return { ok: true, url: feedUrl(token) };
}

/** Replace the signed-in user's feed URL; the old one stops working at once. */
export async function resetCalendarFeed(): Promise<CalendarFeedResult> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, message: NOT_SIGNED_IN };

  const token = await calendarFeedsRepo.reset(userId);
  if (!token) return { ok: false, message: "Your calendar link is already off." };

  revalidatePath("/app/settings");
  return { ok: true, url: feedUrl(token) };
}

/** Turn the signed-in user's calendar feed off; its URL stops working at once. */
export async function turnOffCalendarFeed(): Promise<ActionResult> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, message: NOT_SIGNED_IN };

  await calendarFeedsRepo.remove(userId);
  revalidatePath("/app/settings");
  return { ok: true };
}
