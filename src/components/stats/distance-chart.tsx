import type { DistanceWeek } from "@/lib/workout-stats";
import { ColumnChart } from "./column-chart";

/** km with one decimal at most: "42.2". */
const km = (metres: number) => String(Math.round(metres / 100) / 10);

type Props = {
  weeks: DistanceWeek[];
  /** Monday of the current week, highlighted on the axis. */
  currentWeekStart: string;
};

/**
 * Weekly distance from workout feedback (typed in, or taken from a Strava
 * suggestion: by then it is ordinary feedback). A week with no distance
 * recorded is a gap.
 */
export function DistanceChart({ weeks, currentWeekStart }: Props) {
  return (
    <ColumnChart
      weeks={weeks.map((w) => ({
        start: w.start,
        value: w.distanceM === null ? null : Number(km(w.distanceM)),
        workouts: w.workouts,
      }))}
      currentWeekStart={currentWeekStart}
      title="Distance per week"
      unit="km"
      emptyText="Record a distance on your done workouts to see your weekly kilometres here."
      valueLabel="Distance (km)"
      format={(v) => String(Math.round(v * 10) / 10)}
    />
  );
}
