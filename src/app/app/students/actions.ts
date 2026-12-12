"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { auth } from "@/auth";
import type { ActionResult } from "@/app/app/settings/actions";
import { coaching } from "@/lib/coaching";
import { acceptRequestErrorMessage } from "@/lib/coaching/messages";

const NOT_SIGNED_IN = "You must be signed in.";

async function currentUserId(): Promise<string | null> {
  const session = await auth();
  return session?.user?.id ?? null;
}

/** Accept a coaching request addressed to the signed-in user; starts the relationship. */
export async function acceptCoachingRequest(requestId: string): Promise<ActionResult> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, message: NOT_SIGNED_IN };

  const parsed = z.uuid().safeParse(requestId);
  if (!parsed.success) return { ok: false, message: "Invalid request." };

  const result = await coaching.acceptRequest(userId, parsed.data);
  if (!result.ok) return { ok: false, message: acceptRequestErrorMessage(result.reason) };

  // Students, the sender's settings, and the Students link in every header.
  revalidatePath("/app", "layout");
  return { ok: true };
}

/** Decline a coaching request addressed to the signed-in user. */
export async function declineCoachingRequest(requestId: string): Promise<ActionResult> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, message: NOT_SIGNED_IN };

  const parsed = z.uuid().safeParse(requestId);
  if (!parsed.success) return { ok: false, message: "Invalid request." };

  const declined = await coaching.declineRequest(userId, parsed.data);
  if (!declined) return { ok: false, message: "This request is no longer open." };

  revalidatePath("/app", "layout");
  return { ok: true };
}
