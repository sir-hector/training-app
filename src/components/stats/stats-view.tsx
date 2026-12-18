import Link from "next/link";
import { ReadinessChart } from "@/components/stats/readiness-chart";
import { StatTile } from "@/components/stats/stat-tile";
import { TypeBreakdown } from "@/components/stats/type-breakdown";
import { DistanceChart } from "@/components/stats/distance-chart";
import { ExerciseHistorySection } from "@/components/stats/exercise-history";
import { LoadChart } from "@/components/stats/load-chart";
import { WeeklyChart } from "@/components/stats/weekly-chart";
import { WeightChart } from "@/components/stats/weight-chart";
import { calendarCheckins, calendarWorkouts, type CalendarScope } from "@/lib/calendar";
import { CHECKIN_SCALES } from "@/lib/checkin-form";
import { calendarExerciseHistory } from "@/lib/exercise-history-repo";
import { lastDaysRange, rollingAverage, seriesOf, trend } from "@/lib/checkin-stats";
import {
  computeWorkoutStats,
  lastWeeksRange,
  loadSpike,
  totalsOf,
  weeklyDistance,
  weeklyTrainingLoad,
} from "@/lib/workout-stats";

const WEEKS = 12;
/** Check-in trends cover a shorter window: daily points get crowded. */
const CHECKIN_WEEKS = 8;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

type Props = {
  /** Whose stats and who's looking; from `resolveCalendar`. */
  scope: CalendarScope;
  /** "YYYY-MM-DD" in the viewer's timezone. */
  today: string;
};

/**
 * The stats page body for a calendar: the owner's own, or a student's as
 * seen by their trainer. A trainer's check-ins come through the coaching
 * relationship, which masks body weight in the query unless the student
 * shares it; the weight chart is shown only then.
 */
export async function StatsView({ scope, today }: Props) {
  const trainer = scope.access === "trainer";
  const range = lastWeeksRange(today, WEEKS);
  const checkinRange = lastDaysRange(today, CHECKIN_WEEKS);
  const [workouts, checkins, weightVisible, exercises] = await Promise.all([
    calendarWorkouts.list(scope, range.from, range.to),
    calendarCheckins.list(scope, checkinRange.from, checkinRange.to),
    calendarCheckins.weightVisible(scope),
    // All-time, not the 12 weeks: a record is measured against every earlier session.
    calendarExerciseHistory.list(scope, today),
  ]);
  const stats = computeWorkoutStats(workouts, { ...range, today });
  const weight = weightVisible ? seriesOf(checkins, "weightKg") : null;
  const readiness = CHECKIN_SCALES.map((key) => {
    const points = seriesOf(checkins, key);
    return { key, points, trend: trend(points, today) };
  });
  const load = weeklyTrainingLoad(workouts, range);
  const spike = loadSpike(load);
  const distance = weeklyDistance(workouts, range);

  const thisWeek = stats.weeks[stats.weeks.length - 1];
  const lastFour = totalsOf(stats.weeks.slice(-4));
  const due = lastFour.done + lastFour.missed;
  const { streak } = stats;

  return (
    <>
      <div className="grid grid-cols-3 gap-2 sm:gap-4">
        <StatTile
          label="This week"
          value={`${thisWeek.done} / ${thisWeek.planned}`}
          detail={thisWeek.planned === 0 ? "Nothing planned" : "workouts done"}
        />
        <StatTile
          label="Last 4 weeks"
          value={
            lastFour.completionRate === null ? "–" : `${Math.round(lastFour.completionRate * 100)}%`
          }
          detail={due === 0 ? "Nothing due yet" : `${lastFour.done} of ${due} done`}
        />
        <StatTile
          label="Current streak"
          value={`${streak.weeks}${streak.reachesRangeStart ? "+" : ""}`}
          unit={streak.weeks === 1 ? "week" : "weeks"}
          detail={streak.weeks === 0 ? "Finish a workout to start" : "in a row"}
        />
      </div>

      <div className="bg-card rounded-xl border p-3 sm:p-5">
        <WeeklyChart weeks={stats.weeks} currentWeekStart={thisWeek.start} />
      </div>

      <div className="bg-card rounded-xl border p-3 sm:p-5">
        <LoadChart weeks={load} currentWeekStart={thisWeek.start} spike={spike} />
      </div>

      <div className="bg-card rounded-xl border p-3 sm:p-5">
        <DistanceChart weeks={distance} currentWeekStart={thisWeek.start} />
      </div>

      <div className="bg-card rounded-xl border p-3 sm:p-5">
        <TypeBreakdown byType={stats.totals.byType} weeks={WEEKS} />
      </div>

      <p className="text-muted-foreground text-xs">
        Last {WEEKS} weeks: {plural(stats.totals.done, "workout")} done of {stats.totals.planned}{" "}
        planned. Workouts from today on never count as missed.
      </p>

      <ExerciseHistorySection histories={exercises} trainer={trainer} />

      {weight && (
        <div className="bg-card rounded-xl border p-3 sm:p-5">
          <WeightChart
            points={weight}
            average={rollingAverage(weight)}
            range={checkinRange}
            weeks={CHECKIN_WEEKS}
            owner={!trainer}
          />
        </div>
      )}

      <section
        aria-labelledby="readiness"
        className="bg-card flex flex-col gap-4 rounded-xl border p-3 sm:p-5"
      >
        <div className="flex flex-col gap-0.5">
          <h2
            id="readiness"
            className="font-heading text-base font-semibold tracking-tight sm:text-lg"
          >
            Readiness
          </h2>
          <p className="text-muted-foreground text-xs sm:text-sm">
            Sleep, energy and soreness from {trainer ? "their" : "your"} daily check-ins, last{" "}
            {CHECKIN_WEEKS} weeks.
          </p>
        </div>
        {checkins.length === 0 ? (
          trainer ? (
            <p className="text-muted-foreground text-sm">No check-ins yet.</p>
          ) : (
            <p className="text-muted-foreground text-sm">
              No check-ins yet.{" "}
              <Link href="/app" className="hover:text-foreground underline underline-offset-4">
                Record a check-in
              </Link>{" "}
              to see how your readiness moves.
            </p>
          )
        ) : (
          <div className="grid gap-5 sm:grid-cols-3 sm:gap-6">
            {readiness.map((r) => (
              <ReadinessChart
                key={r.key}
                scale={r.key}
                points={r.points}
                trend={r.trend}
                range={checkinRange}
                weeks={CHECKIN_WEEKS}
              />
            ))}
          </div>
        )}
      </section>
    </>
  );
}
