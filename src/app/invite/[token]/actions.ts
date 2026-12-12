"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { coaching, isTokenFormat } from "@/lib/coaching";
import { inviteErrorMessage } from "@/lib/coaching/messages";

export type AcceptInviteState = { status: "idle" } | { status: "error"; message: string };

/** Accept the invite link, then go to settings where the new trainer shows. */
export async function acceptInvite(
  _prev: AcceptInviteState,
  formData: FormData,
): Promise<AcceptInviteState> {
  const session = await auth();
  if (!session) return { status: "error", message: "You must be signed in." };

  const token = formData.get("token");
  if (!isTokenFormat(token)) return { status: "error", message: inviteErrorMessage("not_found") };

  const result = await coaching.acceptInvite(session.user.id, token);
  if (!result.ok) return { status: "error", message: inviteErrorMessage(result.reason) };

  revalidatePath("/app", "layout");
  redirect("/app/settings");
}
