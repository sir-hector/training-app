import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronLeft, Sparkles } from "lucide-react";
import { z } from "zod";
import { auth } from "@/auth";
import { getToday } from "@/lib/today/server";
import { AppNav } from "@/components/app-nav";
import { HomeLogo } from "@/components/brand/logo";
import { ApplyPlanDialog } from "@/components/plans/apply-plan-dialog";
import { PlanGrid } from "@/components/plans/plan-grid";
import { PlanSettings } from "@/components/plans/plan-settings";
import { coaching } from "@/lib/coaching";
import { displayName } from "@/lib/display-name";
import { eventsRepo, upcomingEventsOfStudents, type EventOption } from "@/lib/events";
import { plansRepo } from "@/lib/plans-repo";

export const metadata: Metadata = {
  title: "Plan",
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export default async function PlanPage({ params }: { params: Promise<{ id: string }> }) {
  const [session, { id }] = await Promise.all([auth(), params]);
  // The proxy already redirects anonymous visitors; this is the real check.
  if (!session) redirect(`/?callbackUrl=/app/plans/${encodeURIComponent(id)}`);

  // A malformed id would make Postgres reject the uuid comparison.
  if (!z.uuid().safeParse(id).success) notFound();
  const plan = await plansRepo.findById(session.user.id, id);
  // Someone else's plan looks exactly like a missing one.
  if (!plan) notFound();

  // Same "today" as the calendar: the user's timezone (see lib/today). The
  // plan can be applied to any active student's calendar as well as one's own.
  const [today, relationships] = await Promise.all([
    getToday(),
    coaching.studentsOf(session.user.id),
  ]);
  // Upcoming events to end the plan on: the user's own, and each student's
  // (read-only; the apply action checks the event again).
  const studentIds = relationships.map((r) => r.student.id);
  const [ownEvents, studentEvents] = await Promise.all([
    eventsRepo.upcoming(session.user.id, today),
    upcomingEventsOfStudents(session.user.id, studentIds, today),
  ]);
  const option = ({ id, date, name, kind }: EventOption): EventOption => ({ id, date, name, kind });
  const students = relationships.map((r) => ({
    id: r.student.id,
    name: displayName(r.student),
    events: studentEvents.get(r.student.id) ?? [],
  }));

  return (
    <main className="mx-auto flex min-h-svh w-full max-w-5xl flex-col gap-5 px-3 py-4 sm:p-8">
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
        <AppNav current="plans" userId={session.user.id} />
      </header>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="font-heading truncate text-2xl font-bold tracking-tight sm:text-3xl">
            {plan.name}
          </h1>
          <p className="text-muted-foreground text-sm">
            {plural(plan.weeks, "week")} · {plural(plan.days.length, "workout")}
          </p>
        </div>
        <ApplyPlanDialog
          planId={plan.id}
          planName={plan.name}
          weeks={plan.weeks}
          workoutCount={plan.days.length}
          todayIso={today}
          events={ownEvents.map(option)}
          students={students}
        />
      </div>

      {plan.draftedByAi && (
        <p
          role="note"
          data-slot="ai-draft-note"
          className="bg-card border-brand/40 flex items-start gap-2 rounded-lg border px-3 py-2 text-sm"
        >
          <Sparkles className="text-brand mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            <span className="font-medium">Drafted by AI — review before applying.</span>{" "}
            <span className="text-muted-foreground">
              Check each workout and change anything that doesn’t suit you.
            </span>
          </span>
        </p>
      )}

      <PlanSettings
        key={`${plan.name}:${plan.weeks}`}
        planId={plan.id}
        name={plan.name}
        weeks={plan.weeks}
        dayWeekIndexes={plan.days.map((d) => d.weekIndex)}
      />

      <PlanGrid planId={plan.id} weeks={plan.weeks} days={plan.days} />
    </main>
  );
}
