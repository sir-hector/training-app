import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { AppNav } from "@/components/app-nav";
import { CheckinButton } from "@/components/calendar/checkin-button";
import { MonthGrid } from "@/components/calendar/month-grid";
import { MonthNav } from "@/components/calendar/month-nav";
import { getMonthGrid } from "@/lib/calendar-grid";
import { checkinsRepo } from "@/lib/checkins-repo";
import { getToday } from "@/lib/today/server";
import { workoutsRepo } from "@/lib/workouts-repo";

const MONTH_PARAM = /^(\d{4})-(\d{2})$/;

function resolveMonth(
  param: string | undefined,
  todayIso: string,
): { year: number; month: number } {
  const m = param?.match(MONTH_PARAM);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    if (month >= 1 && month <= 12 && year >= 1970 && year <= 2200) return { year, month };
  }
  return { year: Number(todayIso.slice(0, 4)), month: Number(todayIso.slice(5, 7)) };
}

export default async function AppPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  // The proxy already redirects anonymous visitors, but verify again here —
  // the proxy is an optimistic check, not the source of truth.
  const [session, params] = await Promise.all([auth(), searchParams]);
  if (!session) redirect("/?callbackUrl=/app");

  // "Today" in the user's timezone (cookie set by TimeZoneSync), not the
  // server's UTC clock, so the highlight and default month are right at midnight.
  const todayIso = await getToday();
  const { year, month } = resolveMonth(params.month, todayIso);
  const grid = getMonthGrid(year, month);

  // Fetch the whole visible range so padding days show their workouts too.
  const days = grid.weeks.flat();
  const [workouts, checkins, todaysCheckin] = await Promise.all([
    workoutsRepo.listByDateRange(session.user.id, days[0].iso, days[days.length - 1].iso),
    checkinsRepo.listByDateRange(session.user.id, days[0].iso, days[days.length - 1].iso),
    // Today may be outside the month being viewed.
    checkinsRepo.get(session.user.id, todayIso),
  ]);

  return (
    <main className="mx-auto flex min-h-svh w-full max-w-5xl flex-col gap-5 px-3 py-4 sm:p-8">
      <header className="flex items-center justify-between gap-2">
        <h1 className="font-heading text-2xl font-bold tracking-tight sm:text-3xl">Training</h1>
        <div className="flex items-center gap-1.5 sm:gap-2">
          <CheckinButton today={todayIso} todaysCheckin={todaysCheckin} />
          <AppNav current="calendar" userId={session.user.id} />
        </div>
      </header>
      <MonthNav year={year} month={month} />
      <MonthGrid grid={grid} todayIso={todayIso} workouts={workouts} checkins={checkins} />
    </main>
  );
}
