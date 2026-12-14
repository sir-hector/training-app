import { addDaysIso } from "@/lib/workout-stats";

/**
 * Flags: warnings a trainer sees next to a student (see CONTEXT.md). Pure:
 * plain data in, flags out, "today" passed in. Dates are ISO "YYYY-MM-DD".
 */

/** The only workout fields the flags need; a full `Workout` row fits. */
export type FlagWorkout = {
  date: string;
  done: boolean;
  pain: boolean;
  painLocation: string | null;
};

/** The only check-in fields the flags need; a readiness row (no weight) fits. */
export type FlagCheckin = {
  date: string;
  sleep: number | null;
  energy: number | null;
  soreness: number | null;
};

export type FlagKind = "pain_reported" | "readiness_dropping" | "no_checkin";

export type StudentFlag = {
  kind: FlagKind;
  /** Short, for the badge: "Pain reported". */
  label: string;
  /** One line more, for the tooltip/accessible name: "left knee, 2 days ago". */
  detail: string;
};

/** Pain on a workout dated within this many days (today included) counts. */
export const PAIN_WINDOW_DAYS = 7;

/** How many of the latest check-ins make up the "recent" readiness. */
export const READINESS_RECENT_COUNT = 3;
/** The recent check-ins are compared with the check-ins of this many days before them. */
export const READINESS_BASELINE_DAYS = 14;
/**
 * Readiness is sleep + energy − soreness, each on a 1–5 scale, so it runs
 * from −3 to 9. A drop of 2 is "clearly below": two scales one step worse
 * (say sleep 4→3 and energy 4→3), or one scale two steps worse. Anything
 * smaller is within the day-to-day noise of three check-ins.
 */
export const READINESS_DROP_THRESHOLD = 2;

/** A student who has checked in before but not for this many days gets a flag. */
export const NO_CHECKIN_DAYS = 5;

/** sleep + energy − soreness, or null when any of the three is missing. */
export function readinessScore(c: FlagCheckin): number | null {
  if (c.sleep === null || c.energy === null || c.soreness === null) return null;
  return c.sleep + c.energy - c.soreness;
}

function mean(values: readonly number[]): number {
  return values.reduce((s, v) => s + v, 0) / values.length;
}

function daysAgo(n: number): string {
  return n === 0 ? "today" : n === 1 ? "yesterday" : `${n} days ago`;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Pain reported on any workout in the last `PAIN_WINDOW_DAYS` days. */
export function painReported(workouts: readonly FlagWorkout[], today: string): StudentFlag | null {
  const from = addDaysIso(today, -(PAIN_WINDOW_DAYS - 1));
  const painful = workouts
    .filter((w) => w.pain && w.date >= from && w.date <= today)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  if (painful.length === 0) return null;
  const latest = painful[0];
  const where = [...new Set(painful.map((w) => w.painLocation?.trim()).filter(Boolean))];
  const detail = `${where.length ? where.join(", ") : "pain"}, ${daysAgo(daysBetween(latest.date, today))}`;
  return { kind: "pain_reported", label: "Pain reported", detail };
}

/**
 * The mean readiness of the last `READINESS_RECENT_COUNT` check-ins is at
 * least `READINESS_DROP_THRESHOLD` below the mean over the
 * `READINESS_BASELINE_DAYS` days before the earliest of them. Needs that
 * many recent check-ins and at least one in the baseline; check-ins without
 * all three scales, or dated after `today`, don't count.
 */
export function readinessDropping(
  checkins: readonly FlagCheckin[],
  today: string,
): StudentFlag | null {
  const scored = checkins
    .filter((c) => c.date <= today)
    .map((c) => ({ date: c.date, score: readinessScore(c) }))
    .filter((c): c is { date: string; score: number } => c.score !== null)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  if (scored.length <= READINESS_RECENT_COUNT) return null;
  const recent = scored.slice(-READINESS_RECENT_COUNT);
  const baselineTo = addDaysIso(recent[0].date, -1);
  const baselineFrom = addDaysIso(baselineTo, -(READINESS_BASELINE_DAYS - 1));
  const baseline = scored.filter((c) => c.date >= baselineFrom && c.date <= baselineTo);
  if (baseline.length === 0) return null;
  const recentMean = mean(recent.map((c) => c.score));
  const baselineMean = mean(baseline.map((c) => c.score));
  if (baselineMean - recentMean < READINESS_DROP_THRESHOLD) return null;
  const fmt = (n: number) => (Math.round(n * 10) / 10).toString();
  return {
    kind: "readiness_dropping",
    label: "Readiness dropping",
    detail: `${fmt(recentMean)} over the last ${READINESS_RECENT_COUNT} check-ins vs ${fmt(baselineMean)} before`,
  };
}

/**
 * No check-in for `NO_CHECKIN_DAYS` days: the latest one is that many or
 * more days before `today`. A student who has never checked in isn't
 * flagged; there is nothing to have stopped.
 */
export function noCheckinFor5Days(
  checkins: readonly FlagCheckin[],
  today: string,
): StudentFlag | null {
  const dates = checkins.map((c) => c.date).filter((d) => d <= today);
  if (dates.length === 0) return null;
  const latest = dates.reduce((a, b) => (a > b ? a : b));
  const days = daysBetween(latest, today);
  if (days < NO_CHECKIN_DAYS) return null;
  return {
    kind: "no_checkin",
    label: `No check-in for ${NO_CHECKIN_DAYS} days`,
    detail: `last check-in ${daysAgo(days)}`,
  };
}

/** Every flag that applies, in display order. */
export function studentFlags(
  data: { workouts: readonly FlagWorkout[]; checkins: readonly FlagCheckin[] },
  today: string,
): StudentFlag[] {
  return [
    painReported(data.workouts, today),
    readinessDropping(data.checkins, today),
    noCheckinFor5Days(data.checkins, today),
  ].filter((f): f is StudentFlag => f !== null);
}
