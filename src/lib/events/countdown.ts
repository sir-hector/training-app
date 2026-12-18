/**
 * The countdown to an event: how many calendar days from today to its date,
 * as text. Pure (no clock unless you pass `now`), so it runs on the server
 * and in the event dialog alike.
 *
 * Days are counted between calendar dates, never as 24-hour periods: "today"
 * is the date in the user's time zone (`todayIn`), and the difference is
 * taken on UTC midnights of both dates, so a DST change (a 23- or 25-hour
 * day) can't make a day disappear or appear twice.
 */
import { todayIn } from "@/lib/today";

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 24 * 60 * 60 * 1000;

function utcMidnight(iso: string): number {
  const m = ISO_DATE.exec(iso);
  if (!m) throw new RangeError(`expected a "YYYY-MM-DD" date, got ${JSON.stringify(iso)}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/** Calendar days from `fromIso` to `toIso`: positive ahead, negative behind, 0 on the day. */
export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((utcMidnight(toIso) - utcMidnight(fromIso)) / DAY_MS);
}

/** From this many days on, the text switches to weeks and days. */
export const WEEKS_FROM_DAYS = 14;

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** 23 → "23 days", 17 → "2 weeks 3 days", 14 → "2 weeks". */
function span(days: number): string {
  if (days < WEEKS_FROM_DAYS) return plural(days, "day");
  const weeks = Math.floor(days / 7);
  const rest = days % 7;
  return rest === 0 ? plural(weeks, "week") : `${plural(weeks, "week")} ${plural(rest, "day")}`;
}

/**
 * The countdown text for an event on `eventIso`, seen on `todayIso`:
 * "Today", "Tomorrow", "13 days to go", "2 weeks 3 days to go", and for a
 * past event "Yesterday", "3 days ago", "2 weeks 1 day ago".
 */
export function countdownText(eventIso: string, todayIso: string): string {
  const days = daysBetween(todayIso, eventIso);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  return days > 0 ? `${span(days)} to go` : `${span(-days)} ago`;
}

/** `countdownText` with today taken in `timeZone` at `now`. */
export function countdownIn(eventIso: string, timeZone: string, now: Date = new Date()): string {
  return countdownText(eventIso, todayIn(timeZone, now));
}
