/**
 * Date maths for copying workouts: repeating one workout every week, and
 * copying a whole Monday–Sunday week onto later weeks. Pure: no I/O and no
 * clock.
 *
 * Dates are calendar days, "YYYY-MM-DD" in the calendar owner's time zone,
 * like every workout date. Arithmetic happens in UTC on the bare date (see
 * `plan-dates`), so month and year ends and DST changes can't shift a copy
 * off its weekday.
 */
import { addDays, dayOfWeekOf, isIsoDate, isMonday } from "@/lib/plan-dates";

/** Repeat a workout for at most this many weeks: at most this many copies. */
export const REPEAT_MAX_WEEKS = 52;

/** Copy a week onto at most this many weeks. */
export const COPY_WEEK_MAX_WEEKS = 12;

export type Checked<T> = ({ ok: true } & T) | { ok: false; message: string };

/**
 * The dates of `weeks` weekly copies of a workout on `date`: one week
 * later, two weeks later, … The workout's own date is not included.
 */
export function weeklyDates(date: string, weeks: number): string[] {
  if (!Number.isInteger(weeks) || weeks < 0) {
    throw new RangeError(`weeks must be a non-negative integer, got ${weeks}`);
  }
  return Array.from({ length: weeks }, (_, i) => addDays(date, (i + 1) * 7));
}

/** The latest "until" date a workout on `date` may repeat to. */
export function lastRepeatDate(date: string): string {
  return addDays(date, REPEAT_MAX_WEEKS * 7);
}

/**
 * "Repeat every week until `until`" for a workout on `date`: how many
 * copies that makes (copies land on or before `until`), or why it can't.
 */
export function repeatWeeks(date: string, until: string): Checked<{ weeks: number }> {
  if (!isIsoDate(date) || !isIsoDate(until)) return { ok: false, message: "Pick an end date." };
  const first = addDays(date, 7);
  if (until < first) {
    return { ok: false, message: "Pick a date at least a week after the workout." };
  }
  if (until > lastRepeatDate(date)) {
    return { ok: false, message: `Repeat for at most ${REPEAT_MAX_WEEKS} weeks.` };
  }
  let weeks = 0;
  while (addDays(date, (weeks + 1) * 7) <= until) weeks++;
  return { ok: true, weeks };
}

/**
 * Copying the week starting `sourceMonday` onto the week starting
 * `targetMonday` and the `weeks - 1` weeks after it: the Monday of every
 * target week, or why it can't be done. The source week may not be one of
 * the targets (that would duplicate the week in place).
 */
export function copyWeekTargets(
  sourceMonday: string,
  targetMonday: string,
  weeks: number,
): Checked<{ targetMondays: string[] }> {
  if (!isMonday(sourceMonday)) return { ok: false, message: "Pick a week to copy." };
  if (!isMonday(targetMonday)) return { ok: false, message: "Pick a week to copy to." };
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > COPY_WEEK_MAX_WEEKS) {
    return { ok: false, message: `Copy to 1–${COPY_WEEK_MAX_WEEKS} weeks.` };
  }
  const targetMondays = [targetMonday, ...weeklyDates(targetMonday, weeks - 1)];
  if (targetMondays.includes(sourceMonday)) {
    return { ok: false, message: "Pick a week other than the one you're copying." };
  }
  return { ok: true, targetMondays };
}

/** Where a workout on `date` (in its Monday–Sunday week) lands in the week of `targetMonday`. */
export function sameWeekdayIn(date: string, targetMonday: string): string {
  if (!isMonday(targetMonday)) {
    throw new RangeError(`expected a Monday, got ${JSON.stringify(targetMonday)}`);
  }
  return addDays(targetMonday, dayOfWeekOf(date));
}
