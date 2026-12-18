import type { Metadata } from "next";
import Link from "next/link";
import { ClipboardList, Pencil } from "lucide-react";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { AppNav } from "@/components/app-nav";
import { CalendarFeedCard } from "@/components/calendar-feed/calendar-feed-card";
import { InviteLink } from "@/components/coaching/invite-link";
import { EndCoachingButton } from "@/components/coaching/end-coaching-button";
import { PendingRequest } from "@/components/coaching/pending-request";
import { PersonRow } from "@/components/coaching/person-row";
import { RequestTrainerForm } from "@/components/coaching/request-trainer-form";
import { ShareWeightSwitch } from "@/components/coaching/share-weight-switch";
import { StravaCard } from "@/components/strava/strava-card";
import { Separator } from "@/components/ui/separator";
import { calendarFeedsRepo } from "@/lib/calendar-feed";
import { coaching } from "@/lib/coaching";
import { displayName } from "@/lib/display-name";
import { isStravaEnabled, strava } from "@/lib/strava";
import { getUserTimeZone } from "@/lib/today/server";
import { HomeLogo } from "@/components/brand/logo";
import { ProfileSummary } from "@/components/training-profile/profile-summary";
import { buttonVariants } from "@/components/ui/button";
import { trainingProfilesRepo } from "@/lib/training-profile";

export const metadata: Metadata = {
  title: "Settings",
};

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ strava?: string }>;
}) {
  // The proxy already redirects anonymous visitors; this is the real check.
  const [session, params] = await Promise.all([auth(), searchParams]);
  if (!session) redirect("/?callbackUrl=/app/settings");
  const userId = session.user.id;

  // Strava stays hidden until its app credentials are configured.
  const stravaEnabled = isStravaEnabled();
  const [trainer, pendingRequest, history, timeZone, calendarFeed, stravaStatus, profile] =
    await Promise.all([
      coaching.activeTrainerOf(userId),
      coaching.pendingRequestOf(userId),
      coaching.history(userId),
      getUserTimeZone(),
      calendarFeedsRepo.status(userId),
      stravaEnabled ? strava.status(userId) : null,
      trainingProfilesRepo.get(userId),
    ]);
  const pastTrainers = history.filter((r) => r.student.id === userId);

  return (
    <main className="mx-auto flex min-h-svh w-full max-w-5xl flex-col gap-6 px-3 py-4 sm:p-8">
      <header className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <HomeLogo />
          <h1 className="font-heading truncate text-2xl font-bold tracking-tight sm:text-3xl">
            Settings
          </h1>
        </div>
        <AppNav current="settings" userId={userId} />
      </header>

      <section aria-labelledby="training-profile-heading" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h2 id="training-profile-heading" className="text-lg font-semibold">
            Training profile
          </h2>
          {profile && (
            <Link
              href="/app/training-profile?from=settings"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <Pencil data-icon="inline-start" aria-hidden />
              Edit
              <span className="sr-only"> training profile</span>
            </Link>
          )}
        </div>
        <div className="bg-card flex flex-col gap-3 rounded-xl border p-3 sm:p-4">
          {profile ? (
            <>
              <ProfileSummary record={profile} />
              <p className="text-muted-foreground text-xs">
                {trainer
                  ? `Only you and ${displayName(trainer.trainer)}, your trainer, can see it.`
                  : "Only you, and a trainer you pick, can see it."}
              </p>
            </>
          ) : (
            <>
              <p className="text-muted-foreground text-sm">
                Your goal, where you are now and when you can train. It helps your trainer plan for
                you.
              </p>
              <Link
                href="/app/training-profile?from=settings"
                className={buttonVariants({ variant: "default", className: "self-start" })}
              >
                <ClipboardList data-icon="inline-start" aria-hidden />
                Fill in your training profile
              </Link>
            </>
          )}
        </div>
      </section>

      <section aria-labelledby="trainer-heading" className="flex flex-col gap-3">
        <h2 id="trainer-heading" className="text-lg font-semibold">
          Trainer
        </h2>
        {trainer ? (
          <div className="bg-card flex flex-col gap-3 rounded-xl border p-3 sm:p-4">
            <PersonRow
              person={trainer.trainer}
              startedAt={trainer.startedAt}
              endedAt={null}
              timeZone={timeZone}
            >
              <EndCoachingButton
                relationshipId={trainer.id}
                otherName={displayName(trainer.trainer)}
                role="student"
              />
            </PersonRow>
            <Separator />
            <ShareWeightSwitch
              relationshipId={trainer.id}
              trainerName={displayName(trainer.trainer)}
              shared={trainer.shareWeight}
            />
          </div>
        ) : (
          <div className="bg-card flex flex-col gap-3 rounded-xl border p-3 sm:p-4">
            <p className="text-muted-foreground text-sm">
              You don&apos;t have a trainer. Open an invite link from them, or ask them by email.
            </p>
            {pendingRequest ? (
              <PendingRequest request={pendingRequest} timeZone={timeZone} />
            ) : (
              <RequestTrainerForm />
            )}
          </div>
        )}
        {trainer && pendingRequest && (
          // Sent before the trainer came along (e.g. via an invite link); let the user tidy up.
          <div className="bg-card rounded-xl border p-3 sm:p-4">
            <PendingRequest request={pendingRequest} timeZone={timeZone} />
          </div>
        )}
        {pastTrainers.length > 0 && (
          <div className="flex flex-col gap-2">
            <h3 className="text-muted-foreground text-sm font-medium">Past trainers</h3>
            <ul className="flex flex-col gap-2" aria-label="Past trainers">
              {pastTrainers.map((r) => (
                <li key={r.id} className="bg-card rounded-xl border p-3 sm:p-4">
                  <PersonRow
                    person={r.trainer}
                    startedAt={r.startedAt}
                    endedAt={r.endedAt}
                    timeZone={timeZone}
                  />
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section aria-labelledby="coach-heading" className="flex flex-col gap-3">
        <h2 id="coach-heading" className="text-lg font-semibold">
          Coach someone
        </h2>
        <div className="bg-card flex flex-col gap-3 rounded-xl border p-3 sm:p-4">
          <p className="text-muted-foreground text-sm">
            Share an invite link with a user to become their trainer. You&apos;ll be able to see
            their calendar and plan workouts for them.
          </p>
          <InviteLink timeZone={timeZone} />
        </div>
      </section>

      <section aria-labelledby="calendar-feed-heading" className="flex flex-col gap-3">
        <h2 id="calendar-feed-heading" className="text-lg font-semibold">
          Calendar subscription
        </h2>
        <div className="bg-card rounded-xl border p-3 sm:p-4">
          <CalendarFeedCard active={calendarFeed !== null} />
        </div>
      </section>

      {stravaEnabled && <StravaCard status={stravaStatus} outcome={params.strava} />}
    </main>
  );
}
