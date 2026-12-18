"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { planDraftsRepo } from "@/lib/plan-drafts";

/**
 * The signed-in user agrees to send their training data to the AI provider
 * to draft plans. Asked once, before the first draft; only ever their own.
 */
export async function consentToAiDrafts(): Promise<{ ok: boolean }> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return { ok: false };
  await planDraftsRepo.consent(userId);
  revalidatePath("/app/plans/draft");
  return { ok: true };
}
