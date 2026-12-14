import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { StudentHeader } from "@/components/coaching/student-header";
import { StatsView } from "@/components/stats/stats-view";
import { getToday } from "@/lib/today/server";
import { studentCalendar } from "../student-calendar";

export const metadata: Metadata = {
  title: "Student stats · Training App",
};

/** A trainer's read-only view of a student's stats; body weight only if the student shares it. */
export default async function StudentStatsPage({ params }: { params: Promise<{ id: string }> }) {
  const [session, { id }] = await Promise.all([auth(), params]);
  // The proxy already redirects anonymous visitors; this is the real check.
  if (!session) redirect(`/?callbackUrl=/app/students/${encodeURIComponent(id)}/stats`);

  const { scope, name, basePath } = await studentCalendar(session.user.id, id);
  const today = await getToday();

  return (
    <main className="mx-auto flex min-h-svh w-full max-w-5xl flex-col gap-6 px-3 py-4 sm:p-8">
      <StudentHeader name={name} basePath={basePath} current="stats" viewerId={session.user.id} />
      <StatsView scope={scope} today={today} />
    </main>
  );
}
