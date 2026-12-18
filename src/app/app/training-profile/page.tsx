import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { AppNav } from "@/components/app-nav";
import { HomeLogo } from "@/components/brand/logo";
import { Questionnaire } from "@/components/training-profile/questionnaire";
import type { CalendarScope } from "@/lib/calendar";
import { calendarEvents } from "@/lib/events";
import { trainingProfilesRepo, type GoalEvent } from "@/lib/training-profile";
import { getToday } from "@/lib/today/server";

export const metadata: Metadata = {
  title: "Training profile",
};

/** Where "Finish", "Skip" and "Cancel" lead: back to Settings or the AI draft page when opened from there. */
function returnPath(from: string | undefined): string {
  if (from === "settings") return "/app/settings";
  if (from === "plan-draft") return "/app/plans/draft";
  return "/app";
}

/**
 * The training profile questionnaire: shown after a new user's first sign-in,
 * opened from the calendar's reminder, and from Settings to edit. Always the
 * signed-in user's own profile.
 */
export default async function TrainingProfilePage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string }>;
}) {
  // The proxy already redirects anonymous visitors; this is the real check.
  const [session, params] = await Promise.all([auth(), searchParams]);
  if (!session) redirect("/?callbackUrl=/app/training-profile");
  const userId = session.user.id;

  const scope: CalendarScope = { viewerId: userId, ownerId: userId, access: "owner" };
  const [status, record, today] = await Promise.all([
    trainingProfilesRepo.status(userId),
    trainingProfilesRepo.get(userId),
    getToday(),
  ]);
  const upcoming = await calendarEvents.upcoming(scope, today);
  const events: GoalEvent[] = upcoming.map(({ id, name, date, distanceM }) => ({
    id,
    name,
    date,
    distanceM,
  }));
  // Keep a linked event that's already past selectable, so editing doesn't drop it.
  if (record?.goalEvent && !events.some((e) => e.id === record.goalEvent?.id)) {
    events.unshift(record.goalEvent);
  }
  const firstTime = status === null;

  return (
    <main className="mx-auto flex min-h-svh w-full max-w-2xl flex-col gap-5 px-3 py-4 sm:p-8">
      <header className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <HomeLogo />
          <h1 className="font-heading truncate text-2xl font-bold tracking-tight sm:text-3xl">
            Training profile
          </h1>
        </div>
        <AppNav userId={userId} />
      </header>
      {firstTime && (
        <p className="text-muted-foreground text-sm">
          Welcome! Tell us about your training: your goal, where you are now and when you can train.
          It takes a couple of minutes, and you can skip it and come back from your calendar or
          Settings.
        </p>
      )}
      <Questionnaire
        profile={record?.profile ?? null}
        events={events}
        returnTo={returnPath(params.from)}
        completed={status?.completed ?? false}
      />
    </main>
  );
}
