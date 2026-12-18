/**
 * A small RFC 5545 (iCalendar) writer for the calendar feed, with no
 * dependency. Pure: no database, no clock. `workoutCalendar` turns workouts
 * into all-day events; the lower-level helpers are exported for tests.
 *
 * Privacy rule: an event carries the workout's type, done state, notes and
 * workout structure, and nothing else. Workout feedback (effort, actual
 * duration and distance, pain, feedback note) and daily check-ins never reach a feed,
 * which is why `FeedWorkout` picks its fields instead of taking a whole row.
 * Events (races, tests) the owner trains for come in as `FeedCalendarEvent`.
 */
import { addDays } from "@/lib/plan-dates";
import { EVENT_KIND_LABEL, formatEventDistance, type EventKind } from "@/lib/events/kinds";
import { summarize, summarizeSets, type WorkoutStructure } from "@/lib/workout-structure";
import { WORKOUT_TYPE_META, type WorkoutType } from "@/lib/workout-types";

const CRLF = "\r\n";
/** RFC 5545 §3.1: lines SHOULD NOT be longer than 75 octets, excluding the line break. */
const MAX_LINE_OCTETS = 75;

/** The only workout fields a feed may read. */
export type FeedWorkout = {
  id: string;
  userId: string;
  createdBy: string | null;
  /** "YYYY-MM-DD" */
  date: string;
  type: WorkoutType;
  notes: string | null;
  structure: WorkoutStructure | null;
  done: boolean;
  updatedAt: Date;
};

/** The only fields of an event (CONTEXT.md, "Event") a feed may read. */
export type FeedCalendarEvent = {
  id: string;
  /** "YYYY-MM-DD" */
  date: string;
  name: string;
  kind: EventKind;
  distanceM: number | null;
  notes: string | null;
  updatedAt: Date;
};

export type FeedEvent = {
  uid: string;
  /** "YYYY-MM-DD"; the event is all-day on this date. */
  date: string;
  /** Last change, written as DTSTAMP. */
  stamp: Date;
  summary: string;
  description?: string | null;
};

/** Escape a TEXT value (RFC 5545 §3.3.11): backslash, semicolon, comma, newlines. */
export function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

const encoder = new TextEncoder();

/**
 * Fold a content line at 75 octets (RFC 5545 §3.1): continuation lines start
 * with one space, which counts toward their 75. Splits only between code
 * points, so a multibyte UTF-8 character is never cut in half.
 */
export function foldLine(line: string): string {
  if (encoder.encode(line).length <= MAX_LINE_OCTETS) return line;
  const parts: string[] = [];
  let current = "";
  let octets = 0;
  // The first line has 75 octets to spend; later ones 74 after the leading space.
  let limit = MAX_LINE_OCTETS;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (octets + size > limit) {
      parts.push(current);
      current = "";
      octets = 0;
      limit = MAX_LINE_OCTETS - 1;
    }
    current += char;
    octets += size;
  }
  parts.push(current);
  return parts.join(`${CRLF} `);
}

/** "2026-12-31" → "20261231" (a DATE value). */
export function icsDate(iso: string): string {
  return iso.replaceAll("-", "");
}

/** A UTC DATE-TIME value, e.g. "20261215T093000Z". */
export function icsDateTime(date: Date): string {
  return `${date.toISOString().slice(0, 19).replace(/[-:]/g, "")}Z`;
}

function eventLines(event: FeedEvent): string[] {
  const lines = [
    "BEGIN:VEVENT",
    `UID:${event.uid}`,
    `DTSTAMP:${icsDateTime(event.stamp)}`,
    `DTSTART;VALUE=DATE:${icsDate(event.date)}`,
    // DTEND is exclusive: an all-day event ends the next day.
    `DTEND;VALUE=DATE:${icsDate(addDays(event.date, 1))}`,
    `SUMMARY:${escapeText(event.summary)}`,
  ];
  if (event.description) lines.push(`DESCRIPTION:${escapeText(event.description)}`);
  lines.push("TRANSP:TRANSPARENT", "END:VEVENT");
  return lines;
}

/** A whole VCALENDAR document, CRLF line endings, folded. */
export function writeCalendar(name: string, events: readonly FeedEvent[]): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Inlane//Calendar feed//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(name)}`,
    // Hints for how often to refetch; matches the route's Cache-Control.
    "REFRESH-INTERVAL;VALUE=DURATION:PT15M",
    "X-PUBLISHED-TTL:PT15M",
    ...events.flatMap(eventLines),
    "END:VCALENDAR",
  ];
  return lines.map(foldLine).join(CRLF) + CRLF;
}

/** "Run", "✓ Run", "Run (from Marek)", "✓ Run (from Marek)". */
export function workoutSummary(workout: FeedWorkout, trainerName: string | null): string {
  const label = WORKOUT_TYPE_META[workout.type].label;
  const assigned = workout.createdBy !== null && workout.createdBy !== workout.userId;
  const from = assigned ? ` (from ${trainerName ?? "your trainer"})` : "";
  return `${workout.done ? "✓ " : ""}${label}${from}`;
}

/** The workout structure summary (plus one line per exercise for strength), then the notes. */
export function workoutDescription(workout: FeedWorkout): string | null {
  const blocks: string[] = [];
  const structure = workout.structure;
  if (structure) {
    const lines = [summarize(structure)];
    if (structure.kind === "strength") {
      for (const exercise of structure.exercises) {
        lines.push(`${exercise.name}: ${summarizeSets(exercise)}`);
      }
    }
    blocks.push(lines.join("\n"));
  }
  const notes = workout.notes?.trim();
  if (notes) blocks.push(notes);
  return blocks.length > 0 ? blocks.join("\n\n") : null;
}

/** "🏁 Berlin Marathon". */
export function eventSummary(event: FeedCalendarEvent): string {
  return `🏁 ${event.name}`;
}

/** "Race · 42.195 km", then the notes. */
export function eventDescription(event: FeedCalendarEvent): string {
  const head = [
    EVENT_KIND_LABEL[event.kind],
    event.distanceM !== null ? formatEventDistance(event.distanceM) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const notes = event.notes?.trim();
  return notes ? `${head}\n\n${notes}` : head;
}

export type WorkoutCalendarOptions = {
  /** The app's host, for globally unique UIDs: `<workout id>@<host>`. */
  host: string;
  /** Display names of trainers who added assigned workouts, keyed by user id. */
  creators: Readonly<Record<string, string>>;
  /** Calendar name shown by the subscribing app. */
  name?: string;
  /** The owner's events, as all-day entries named "🏁 {name}". */
  events?: readonly FeedCalendarEvent[];
};

/**
 * One all-day entry per workout and per event. Reads only the fields of
 * `FeedWorkout` and `FeedCalendarEvent`. Event UIDs are `event-<id>@<host>`,
 * so they can never collide with a workout's.
 */
export function workoutCalendar(
  workouts: readonly FeedWorkout[],
  { host, creators, name = "Training", events = [] }: WorkoutCalendarOptions,
): string {
  const eventEntries = events.map((e): FeedEvent => ({
    uid: `event-${e.id}@${host}`,
    date: e.date,
    stamp: e.updatedAt,
    summary: eventSummary(e),
    description: eventDescription(e),
  }));
  const workoutEntries = workouts.map((w): FeedEvent => ({
    uid: `${w.id}@${host}`,
    date: w.date,
    stamp: w.updatedAt,
    summary: workoutSummary(w, w.createdBy ? (creators[w.createdBy] ?? null) : null),
    description: workoutDescription(w),
  }));
  return writeCalendar(name, [...eventEntries, ...workoutEntries]);
}
