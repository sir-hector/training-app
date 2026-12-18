import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft, ClipboardList } from "lucide-react";
import { auth } from "@/auth";
import { AppNav } from "@/components/app-nav";
import { HomeLogo } from "@/components/brand/logo";
import { AiConsent } from "@/components/plan-drafts/ai-consent";
import { DraftPlanForm } from "@/components/plan-drafts/draft-plan-form";
import { AI_PLAN_MAX_WEEKS, getPlanDraftProvider } from "@/lib/ai";
import { AI_DRAFTS_PER_DAY, draftReadiness } from "@/lib/plan-drafts";
import {
  GOAL_KIND_LABEL,
  SPORTS,
  SPORT_LABEL,
  WEEKDAY_LABEL,
  type TrainingProfile,
} from "@/lib/training-profile/schema";
import { getToday } from "@/lib/today/server";

export const metadata: Metadata = {
  title: "Draft a plan with AI",
};

/** "Race · Tue, Thu, Sat · 2 × Run, 1 × Strength" */
function profileLine(profile: TrainingProfile): string {
  const { goal, availability } = profile;
  const days = availability.days.map((d) => WEEKDAY_LABEL[d.weekday].slice(0, 3)).join(", ");
  const sessions = SPORTS.filter((s) => availability.sessions[s] > 0)
    .map((s) => `${availability.sessions[s]} × ${SPORT_LABEL[s]}`)
    .join(", ");
  return [GOAL_KIND_LABEL[goal.kind], days, sessions].join(" · ");
}

/**
 * Draft a plan with AI from the signed-in user's training profile: the
 * one-time consent first, then the length and the draft. Always the user's
 * own plans; the draft opens in the plan editor to review before applying.
 */
export default async function DraftPlanPage() {
  const session = await auth();
  // The proxy already redirects anonymous visitors; this is the real check.
  if (!session) redirect("/?callbackUrl=/app/plans/draft");
  const userId = session.user.id;

  const provider = getPlanDraftProvider();
  const today = await getToday();
  const readiness = provider ? await draftReadiness(userId, today) : null;

  return (
    <main className="mx-auto flex min-h-svh w-full max-w-2xl flex-col gap-5 px-3 py-4 sm:p-8">
      <header className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3">
          <HomeLogo />
          <Link
            href="/app/plans"
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm"
          >
            <ChevronLeft className="size-4" aria-hidden />
            All plans
          </Link>
        </div>
        <AppNav current="plans" userId={userId} />
      </header>

      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-bold tracking-tight sm:text-3xl">
          Draft a plan with AI
        </h1>
        <p className="text-muted-foreground text-sm">
          An AI drafts a multi-week plan from your training profile. It opens in the plan editor for
          you to review and change; nothing goes on your calendar until you apply it.
        </p>
      </div>

      {!provider || !readiness ? (
        <p className="text-muted-foreground rounded-xl border border-dashed p-6 text-center text-sm">
          Drafting with AI isn’t switched on yet.
        </p>
      ) : !readiness.profile ? (
        <section className="bg-card flex flex-col items-start gap-3 rounded-xl border p-4 text-sm sm:p-5">
          <p className="flex items-start gap-2">
            <ClipboardList className="text-brand mt-0.5 size-4 shrink-0" aria-hidden />
            Drafting starts from your training profile: your goal, where you are now and when you
            can train. Fill it in first.
          </p>
          <Link
            href="/app/training-profile?from=plan-draft"
            className="font-medium underline underline-offset-4 hover:no-underline"
          >
            Fill in your training profile
          </Link>
        </section>
      ) : !readiness.consented ? (
        <AiConsent provider={provider.label} external={provider.external} />
      ) : (
        <>
          <p className="text-sm" data-testid="draft-profile">
            <span className="text-muted-foreground">From your training profile: </span>
            {profileLine(readiness.profile.profile)}
            {readiness.profile.goalEvent && (
              <span className="text-muted-foreground">
                {" "}
                · ends in the week of {readiness.profile.goalEvent.name}
              </span>
            )}
            {" · "}
            <Link
              href="/app/training-profile?from=plan-draft"
              className="underline underline-offset-4 hover:no-underline"
            >
              Edit
            </Link>
          </p>
          <DraftPlanForm
            defaultWeeks={readiness.defaultWeeks}
            maxWeeks={AI_PLAN_MAX_WEEKS}
            remaining={readiness.remaining}
            perDay={AI_DRAFTS_PER_DAY}
          />
        </>
      )}
    </main>
  );
}
