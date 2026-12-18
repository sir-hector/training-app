import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { AppNav } from "@/components/app-nav";
import { EndCoachingButton } from "@/components/coaching/end-coaching-button";
import { PersonRow } from "@/components/coaching/person-row";
import { RequestRow } from "@/components/coaching/request-row";
import { StudentRow } from "@/components/coaching/student-row";
import { coaching } from "@/lib/coaching";
import { displayName } from "@/lib/display-name";
import { studentInsights } from "@/lib/student-insights";
import { getToday, getUserTimeZone } from "@/lib/today/server";
import { HomeLogo } from "@/components/brand/logo";

export const metadata: Metadata = {
  title: "Students",
};

export default async function StudentsPage() {
  // The proxy already redirects anonymous visitors; this is the real check.
  const session = await auth();
  if (!session) redirect("/?callbackUrl=/app/students");
  const userId = session.user.id;

  // "Today" in the trainer's timezone, as on their own calendar.
  const today = await getToday();
  const [students, requests, history, timeZone] = await Promise.all([
    studentInsights(userId, today),
    coaching.requestsFor(userId),
    coaching.history(userId),
    getUserTimeZone(),
  ]);
  const pastStudents = history.filter((r) => r.trainer.id === userId);

  return (
    <main className="mx-auto flex min-h-svh w-full max-w-5xl flex-col gap-6 px-3 py-4 sm:p-8">
      <header className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <HomeLogo />
          <h1 className="font-heading truncate text-2xl font-bold tracking-tight sm:text-3xl">
            Students
          </h1>
        </div>
        <AppNav current="students" userId={userId} />
      </header>

      {requests.length > 0 && (
        <section aria-labelledby="requests-heading" className="flex flex-col gap-2">
          <h2 id="requests-heading" className="text-lg font-semibold">
            Requests
          </h2>
          <p className="text-muted-foreground text-sm">
            These users asked you to be their trainer. Accepting lets you see their calendar and
            plan workouts for them.
          </p>
          <ul className="flex flex-col gap-2" aria-label="Coaching requests">
            {requests.map((r) => (
              <li key={r.id} className="bg-card rounded-xl border p-3 sm:p-4">
                <RequestRow request={r} timeZone={timeZone} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {students.length === 0 ? (
        <p className="text-muted-foreground rounded-xl border border-dashed p-6 text-center text-sm">
          No students yet.{" "}
          <Link href="/app/settings" className="text-foreground underline underline-offset-4">
            Create an invite link
          </Link>{" "}
          in Settings to coach someone, or accept a request.
        </p>
      ) : (
        <ul className="flex flex-col gap-2" aria-label="Your students">
          {students.map((s) => (
            <li key={s.relationship.id} className="bg-card rounded-xl border p-3 sm:p-4">
              <StudentRow insight={s} timeZone={timeZone} today={today}>
                <EndCoachingButton
                  relationshipId={s.relationship.id}
                  otherName={displayName(s.relationship.student)}
                  role="trainer"
                />
              </StudentRow>
            </li>
          ))}
        </ul>
      )}

      {pastStudents.length > 0 && (
        <section aria-labelledby="past-students-heading" className="flex flex-col gap-2">
          <h2 id="past-students-heading" className="text-muted-foreground text-sm font-medium">
            Past students
          </h2>
          <ul className="flex flex-col gap-2" aria-label="Past students">
            {pastStudents.map((r) => (
              <li key={r.id} className="bg-card rounded-xl border p-3 sm:p-4">
                <PersonRow
                  person={r.student}
                  startedAt={r.startedAt}
                  endedAt={r.endedAt}
                  timeZone={timeZone}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
