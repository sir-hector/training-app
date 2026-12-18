/**
 * Drafting a plan with AI, for the signed-in user's own plans (see
 * CONTEXT.md, "AI plan draft"): the user must have a finished training
 * profile and have agreed, once, to send it to the AI provider; each user
 * gets `AI_DRAFTS_PER_DAY` drafts a day (their calendar day). The draft is
 * saved as an ordinary plan of theirs, marked as drafted by AI, and nothing
 * touches the calendar until they apply it.
 *
 * **Every function takes `userId` first and only reads and writes that
 * user's rows.** Drafting for a student isn't offered.
 */
import { and, count, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { aiPlanDrafts, trainingProfiles } from "@/db/schema";
import {
  defaultDraftWeeks,
  draftPlan,
  type DraftStage,
  type PlanDraftProvider,
  type ProviderFailure,
} from "@/lib/ai";
import { plansRepo } from "@/lib/plans-repo";
import { trainingProfilesRepo, type TrainingProfileRecord } from "@/lib/training-profile";
import type { GoalKind } from "@/lib/training-profile/schema";

export const AI_DRAFTS_PER_DAY = 5;

export const planDraftsRepo = {
  /** When the user agreed to send their training data to the AI provider; null until then. */
  async consentedAt(userId: string): Promise<Date | null> {
    const [row] = await db
      .select({ at: trainingProfiles.aiConsentAt })
      .from(trainingProfiles)
      .where(eq(trainingProfiles.userId, userId));
    return row?.at ?? null;
  },

  /** Record the user's consent (keeping the first time they gave it). */
  async consent(userId: string): Promise<void> {
    await db
      .insert(trainingProfiles)
      .values({ userId, aiConsentAt: new Date() })
      .onConflictDoUpdate({
        target: trainingProfiles.userId,
        set: { aiConsentAt: sql`coalesce(${trainingProfiles.aiConsentAt}, now())` },
      });
  },

  /** Drafts the user started on `day`. */
  async usedOn(userId: string, day: string): Promise<number> {
    const [row] = await db
      .select({ n: count() })
      .from(aiPlanDrafts)
      .where(and(eq(aiPlanDrafts.userId, userId), eq(aiPlanDrafts.day, day)));
    return row?.n ?? 0;
  },

  /**
   * Take one of the user's drafts for `day`: its id, or null when they've
   * used them all. One statement, so the count and the insert agree.
   * Known race: two drafts started at the same instant can both pass the
   * count; accepted, it takes two concurrent requests by one user.
   */
  async reserve(userId: string, day: string): Promise<string | null> {
    const result = await db.execute<{ id: string }>(sql`
      insert into ${aiPlanDrafts} (user_id, day)
      select ${userId}, ${day}::date
      where (
        select count(*) from ${aiPlanDrafts}
        where ${aiPlanDrafts.userId} = ${userId} and ${aiPlanDrafts.day} = ${day}::date
      ) < ${AI_DRAFTS_PER_DAY}
      returning id`);
    return result.rows[0]?.id ?? null;
  },

  /** Give a draft back (the provider never answered). */
  async release(userId: string, id: string): Promise<void> {
    await db
      .delete(aiPlanDrafts)
      .where(and(eq(aiPlanDrafts.userId, userId), eq(aiPlanDrafts.id, id)));
  },
};

/** What the draft page needs to know before drafting. */
export type DraftReadiness = {
  profile: TrainingProfileRecord | null;
  consented: boolean;
  remaining: number;
  /** The suggested length: through the goal's race week, or the default. */
  defaultWeeks: number;
};

export async function draftReadiness(userId: string, today: string): Promise<DraftReadiness> {
  const [profile, consentedAt, used] = await Promise.all([
    trainingProfilesRepo.get(userId),
    planDraftsRepo.consentedAt(userId),
    planDraftsRepo.usedOn(userId, today),
  ]);
  return {
    profile,
    consented: consentedAt !== null,
    remaining: Math.max(0, AI_DRAFTS_PER_DAY - used),
    defaultWeeks: defaultDraftWeeks(profile?.goalEvent ?? null, today),
  };
}

export type DraftRefusal = "no_profile" | "no_consent" | "limit" | ProviderFailure | "invalid";

export type DraftForResult =
  { ok: true; planId: string } | { ok: false; reason: DraftRefusal; message: string };

export const DRAFT_REFUSAL_MESSAGE: Record<DraftRefusal, string> = {
  no_profile: "Fill in your training profile first.",
  no_consent: "Agree to send your training data first.",
  limit: `You've used today's ${AI_DRAFTS_PER_DAY} drafts. Try again tomorrow.`,
  rate_limited:
    "The AI's free quota is used up for the moment. Try again in a few minutes; this one didn't count.",
  unavailable: "The AI didn't answer. Try again in a moment; this one didn't count.",
  invalid:
    "The AI's plan didn't fit your profile, even on a second try. Try again, or adjust your profile.",
};

const refuse = (reason: DraftRefusal): DraftForResult => ({
  ok: false,
  reason,
  message: DRAFT_REFUSAL_MESSAGE[reason],
});

const PLAN_NAME: Record<GoalKind, string> = {
  race: "Race plan",
  strength: "Strength plan",
  general_fitness: "Fitness plan",
  weight_loss: "Weight loss plan",
};

export type DraftForOptions = {
  weeks: number;
  /** The user's date, "YYYY-MM-DD": the day the draft counts against. */
  today: string;
  provider: PlanDraftProvider;
  signal?: AbortSignal;
  onStage?: (stage: DraftStage) => void;
};

/**
 * Draft a plan of `weeks` weeks from the user's training profile and save
 * it as their plan. Refuses without a profile, without consent, or once
 * today's drafts are used; a draft the provider couldn't answer (quota,
 * outage) doesn't count.
 */
export async function draftPlanFor(
  userId: string,
  { weeks, today, provider, signal, onStage }: DraftForOptions,
): Promise<DraftForResult> {
  const [record, consentedAt] = await Promise.all([
    trainingProfilesRepo.get(userId),
    planDraftsRepo.consentedAt(userId),
  ]);
  if (!record) return refuse("no_profile");
  if (!consentedAt) return refuse("no_consent");

  const reservation = await planDraftsRepo.reserve(userId, today);
  if (!reservation) return refuse("limit");

  const result = await draftPlan(record.profile, record.goalEvent, {
    weeks,
    today,
    provider,
    signal,
    onStage,
  });
  if (!result.ok) {
    // The problems are about the plan or the provider, never the user's data.
    console.warn(`[plan-drafts] draft failed (${result.failure})`, result.errors);
    if (result.failure !== "invalid") await planDraftsRepo.release(userId, reservation);
    return refuse(result.failure);
  }

  const plan = await plansRepo.createDrafted(userId, {
    name: `${PLAN_NAME[record.profile.goal.kind]} (AI draft)`,
    weeks: result.plan.weeks,
    days: result.plan.days,
  });
  return { ok: true, planId: plan.id };
}
