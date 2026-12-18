import { MonthGrid } from "@/components/calendar/month-grid";
import { MonthNav } from "@/components/calendar/month-nav";
import { calendarComments, calendarWorkouts, creatorsOf, type CalendarScope } from "@/lib/calendar";
import { getMonthGrid } from "@/lib/calendar-grid";
import { checkinsRepo } from "@/lib/checkins-repo";
import { calendarExerciseHistory } from "@/lib/exercise-history-repo";
import { calendarEvents } from "@/lib/events";
import { snapToMonday } from "@/lib/plan-dates";
import type { StravaCalendar } from "@/lib/strava/suggestions";
import { CalendarProvider } from "./calendar-context";
import { CopyWeekDialog, type CopyableWeek } from "./copy-week-dialog";
import { EventsCountdown } from "./events-countdown";

const MONTH_PARAM = /^(\d{4})-(\d{2})$/;

export function resolveMonth(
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

/** The days the month grid shows, padding days included: what to load for it. */
export function visibleRange(
  monthParam: string | undefined,
  todayIso: string,
): { from: string; to: string } {
  const { year, month } = resolveMonth(monthParam, todayIso);
  const days = getMonthGrid(year, month).weeks.flat();
  return { from: days[0].iso, to: days[days.length - 1].iso };
}

type Props = {
  /** Whose calendar and who's looking; from `resolveCalendar`. */
  scope: CalendarScope;
  /** "?month=YYYY-MM" as typed; anything else falls back to today's month. */
  monthParam: string | undefined;
  /** "YYYY-MM-DD" in the viewer's timezone. */
  todayIso: string;
  /** Where this calendar's month links point. */
  basePath: string;
  /**
   * The owner's Strava suggestions for `visibleRange`. Only the owner's own
   * page passes them; a trainer's view of a student never does.
   */
  strava?: StravaCalendar;
};

/**
 * One month of a calendar: the owner's own or a student's as seen by their
 * trainer. Loads the data for the whole visible
 * grid and hands the components the scope through `CalendarProvider`.
 */
export async function CalendarView({ scope, monthParam, todayIso, basePath, strava }: Props) {
  const trainer = scope.access === "trainer";
  const { year, month } = resolveMonth(monthParam, todayIso);
  const grid = getMonthGrid(year, month);

  // Fetch the whole visible range so padding days show their workouts too.
  const days = grid.weeks.flat();
  const from = days[0].iso;
  const to = days[days.length - 1].iso;
  const [workouts, checkins, comments, events, upcoming, records] = await Promise.all([
    calendarWorkouts.list(scope, from, to),
    // A trainer sees that the student checked in, never their weight.
    trainer
      ? checkinsRepo.listReadinessByDateRange(scope.ownerId, from, to)
      : checkinsRepo.listByDateRange(scope.ownerId, from, to),
    // Comment counts and the viewer's unread flags: one grouped query.
    calendarComments.summaries(scope, from, to),
    // Events: the month's, and every upcoming one for the countdown.
    calendarEvents.list(scope, from, to),
    calendarEvents.upcoming(scope, todayIso),
    // Personal records set in this range, measured against all earlier sessions.
    calendarExerciseHistory.records(scope, from, to, todayIso),
  ]);
  const creators = await creatorsOf(workouts);

  // "Copy week" offers the grid's weeks; it opens on today's week when it's
  // shown, otherwise on the week of the month's first day.
  const copyableWeeks: CopyableWeek[] = grid.weeks.map((week) => ({
    monday: week[0].iso,
    count: workouts.filter((w) => w.date >= week[0].iso && w.date <= week[6].iso).length,
  }));
  const todaysMonday = snapToMonday(todayIso);
  const defaultMonday = copyableWeeks.some((w) => w.monday === todaysMonday)
    ? todaysMonday
    : (grid.weeks.find((week) => week.some((d) => d.inMonth && d.day === 1)) ?? grid.weeks[0])[0]
        .iso;

  return (
    <CalendarProvider
      value={{
        ownerId: trainer ? scope.ownerId : undefined,
        viewerId: scope.viewerId,
        access: scope.access,
        basePath,
        creators,
        comments,
        records,
        // Belt and braces: never hand Strava data to anyone but the owner.
        ...(scope.access === "owner" && strava && { strava }),
      }}
    >
      <EventsCountdown events={upcoming} todayIso={todayIso} basePath={basePath} />
      <MonthNav
        year={year}
        month={month}
        basePath={basePath}
        actions={<CopyWeekDialog weeks={copyableWeeks} defaultMonday={defaultMonday} />}
      />
      <MonthGrid
        grid={grid}
        todayIso={todayIso}
        workouts={workouts}
        checkins={checkins}
        events={events}
      />
    </CalendarProvider>
  );
}
