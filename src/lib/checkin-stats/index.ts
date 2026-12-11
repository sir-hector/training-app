import { addDaysIso } from "@/lib/workout-stats";

/**
 * Trends from daily check-ins. Pure: no I/O and no clock; "today" is passed
 * in. Dates are ISO "YYYY-MM-DD" strings; windows are calendar days, so a
 * skipped day counts as a gap rather than shifting the window.
 */

/** One recorded value on one day. */
export type Point = { date: string; value: number };

/** The only check-in fields the stats need; a full row fits, a readiness row too. */
export type StatsCheckin = {
  date: string;
  weightKg?: number | null;
  sleep: number | null;
  energy: number | null;
  soreness: number | null;
};

export type TrendDirection = "up" | "down" | "flat";

export type Trend = {
  /** Null when either window has no data. */
  direction: TrendDirection | null;
  /** Mean of the last 7 days (ending `to`), null when empty. */
  recent: number | null;
  /** Mean of the 7 days before that, null when empty. */
  previous: number | null;
  /** recent − previous, null when either is missing. */
  delta: number | null;
};

/** Below this absolute change between windows the trend reads as flat. */
export const FLAT_BAND = 0.25;
export const WINDOW_DAYS = 7;

/** The last `weeks` weeks of days ending on `today`, inclusive. */
export function lastDaysRange(today: string, weeks: number): { from: string; to: string } {
  if (!Number.isInteger(weeks) || weeks < 1) {
    throw new RangeError(`weeks must be a positive integer, got ${weeks}`);
  }
  return { from: addDaysIso(today, -(weeks * 7 - 1)), to: today };
}

/**
 * The recorded values of one field as points, oldest first. Days where the
 * field wasn't recorded are left out (not zero). Duplicate dates keep the
 * last one.
 */
export function seriesOf(
  checkins: readonly StatsCheckin[],
  key: "weightKg" | "sleep" | "energy" | "soreness",
): Point[] {
  const byDate = new Map<string, number>();
  for (const c of checkins) {
    const v = c[key];
    if (typeof v === "number" && Number.isFinite(v)) byDate.set(c.date, v);
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, value]) => ({ date, value }));
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((s, v) => s + v, 0) / values.length;
}

/**
 * For every point, the mean of all points within the `days` calendar days
 * ending on it (the point itself included). With gaps the window simply holds
 * fewer points; a lone point is its own average.
 */
export function rollingAverage(points: readonly Point[], days: number = WINDOW_DAYS): Point[] {
  if (!Number.isInteger(days) || days < 1) {
    throw new RangeError(`days must be a positive integer, got ${days}`);
  }
  const sorted = [...points].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return sorted.map((p) => {
    const from = addDaysIso(p.date, -(days - 1));
    const window = sorted.filter((q) => q.date >= from && q.date <= p.date).map((q) => q.value);
    return { date: p.date, value: mean(window)! };
  });
}

/**
 * Compare the last `WINDOW_DAYS` days ending on `to` with the `WINDOW_DAYS`
 * before them. A change within ±`FLAT_BAND` is flat; with no data in either
 * window there is no trend.
 */
export function trend(points: readonly Point[], to: string): Trend {
  const recentFrom = addDaysIso(to, -(WINDOW_DAYS - 1));
  const previousFrom = addDaysIso(recentFrom, -WINDOW_DAYS);
  const recent = mean(
    points.filter((p) => p.date >= recentFrom && p.date <= to).map((p) => p.value),
  );
  const previous = mean(
    points.filter((p) => p.date >= previousFrom && p.date < recentFrom).map((p) => p.value),
  );
  if (recent === null || previous === null) {
    return { direction: null, recent, previous, delta: null };
  }
  const delta = recent - previous;
  const direction: TrendDirection =
    Math.abs(delta) <= FLAT_BAND ? "flat" : delta > 0 ? "up" : "down";
  return { direction, recent, previous, delta };
}
