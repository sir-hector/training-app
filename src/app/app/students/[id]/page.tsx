import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { CalendarView } from "@/components/calendar/calendar-view";
import { StudentHeader } from "@/components/coaching/student-header";
import { StudentProfile } from "@/components/training-profile/student-profile";
import { calendarTrainingProfile } from "@/lib/training-profile";
import { getToday } from "@/lib/today/server";
import { studentCalendar } from "./student-calendar";

export const metadata: Metadata = {
  title: "Student",
};

/** A trainer's view of a student's calendar: plan assigned workouts here. */
export default async function StudentCalendarPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ month?: string }>;
}) {
  const [session, { id }, query] = await Promise.all([auth(), params, searchParams]);
  // The proxy already redirects anonymous visitors; this is the real check.
  if (!session) redirect(`/?callbackUrl=/app/students/${encodeURIComponent(id)}`);

  const { scope, name, basePath } = await studentCalendar(session.user.id, id);
  const [todayIso, profile] = await Promise.all([
    // "Today" in the trainer's timezone, as on their own calendar.
    getToday(),
    // Read-only: the student fills it in themselves.
    calendarTrainingProfile.read(scope),
  ]);

  return (
    <main className="mx-auto flex min-h-svh w-full max-w-5xl flex-col gap-5 px-3 py-4 sm:p-8">
      <StudentHeader
        name={name}
        basePath={basePath}
        current="calendar"
        viewerId={session.user.id}
      />
      <StudentProfile record={profile} name={name} />
      <CalendarView
        scope={scope}
        monthParam={query.month}
        todayIso={todayIso}
        basePath={basePath}
      />
    </main>
  );
}
