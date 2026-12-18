import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { AppNav } from "@/components/app-nav";
import { CalendarView, visibleRange } from "@/components/calendar/calendar-view";
import { CheckinButton } from "@/components/calendar/checkin-button";
import type { CalendarScope } from "@/lib/calendar";
import { checkinsRepo } from "@/lib/checkins-repo";
import { isStravaEnabled, stravaSuggestions } from "@/lib/strava";
import { getToday } from "@/lib/today/server";
import { HomeLogo } from "@/components/brand/logo";
import { ProfileReminder } from "@/components/training-profile/profile-reminder";
import { trainingProfilesRepo } from "@/lib/training-profile";

export default async function AppPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  // The proxy already redirects anonymous visitors, but verify again here —
  // the proxy is an optimistic check, not the source of truth.
  const [session, params] = await Promise.all([auth(), searchParams]);
  if (!session) redirect("/?callbackUrl=/app");
  const userId = session.user.id;

  // A new user meets the training profile questionnaire first. Skipping or
  // finishing it creates their row, so this happens once.
  const profileStatus = await trainingProfilesRepo.status(userId);
  if (!profileStatus) redirect("/app/training-profile");
  const showProfileReminder = !profileStatus.completed && !profileStatus.reminderDismissed;

  // "Today" in the user's timezone (cookie set by TimeZoneSync), not the
  // server's UTC clock, so the highlight and default month are right at midnight.
  const todayIso = await getToday();
  // One's own calendar needs no lookup: the viewer is the owner.
  const scope: CalendarScope = { viewerId: userId, ownerId: userId, access: "owner" };
  const range = visibleRange(params.month, todayIso);
  const [todaysCheckin, strava] = await Promise.all([
    // Today may be outside the month being viewed.
    checkinsRepo.get(userId, todayIso),
    // Strava suggestions are the owner's alone, so only this page loads them.
    isStravaEnabled() ? stravaSuggestions.forRange(scope, range.from, range.to) : undefined,
  ]);

  return (
    <main className="mx-auto flex min-h-svh w-full max-w-5xl flex-col gap-5 px-3 py-4 sm:p-8">
      <header className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <HomeLogo />
          <h1 className="font-heading truncate text-2xl font-bold tracking-tight sm:text-3xl">
            Training
          </h1>
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2">
          <CheckinButton today={todayIso} todaysCheckin={todaysCheckin} />
          <AppNav current="calendar" userId={userId} />
        </div>
      </header>
      {showProfileReminder && <ProfileReminder />}
      <CalendarView
        scope={scope}
        monthParam={params.month}
        todayIso={todayIso}
        basePath="/app"
        strava={strava}
      />
    </main>
  );
}
