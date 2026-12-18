import type { WorkoutStructure } from "@/lib/workout-structure";

/**
 * Exercise history and personal records. Pure: no I/O and no clock; "today"
 * is passed in. Built from strength workouts' structure, so nothing new is
 * stored: a workout's ticked exercises are its exercise history.
 *
 * What counts: exercises ticked done, on workouts dated today or earlier
 * (the workout itself need not be done yet). A set with a weight counts for
 * the est. 1RM and heaviest-weight records; a set without one (bodyweight)
 * counts for a reps record only.
 */

/** Epley is only trusted up to this many reps; heavier-rep sets get no est. 1RM. */
export const MAX_E1RM_REPS = 12;

export type HistorySet = { reps: number; weightKg?: number };

/** The workout fields history needs; a full `Workout` row fits. */
export type HistoryWorkout = {
  id: string;
  date: string;
  structure: WorkoutStructure | null;
};

/** What a session beat: est. 1RM, heaviest weight, or most bodyweight reps. */
export type RecordKind = "e1rm" | "weight" | "reps";

export type ExerciseSession = {
  workoutId: string;
  /** "YYYY-MM-DD" */
  date: string;
  /** The session's top set: best est. 1RM, else heaviest weight, else most reps. */
  bestSet: HistorySet;
  /** Best est. 1RM of the session's sets, or null when no set has one. */
  e1rm: number | null;
  /** Heaviest weight lifted in the session, or null for bodyweight only. */
  heaviestKg: number | null;
  /** Most reps in one bodyweight set, or null when every set had a weight. */
  bodyweightReps: number | null;
  /** Records this session set; empty for none. Never set by the first session. */
  records: RecordKind[];
};

export type ExerciseHistory = {
  /** Normalised name: the exercise's identity. */
  key: string;
  /** Display name, as written most recently. */
  name: string;
  /** Oldest first. */
  sessions: ExerciseSession[];
  /** Best est. 1RM ever, or null when no set has one. */
  bestE1rm: number | null;
  heaviestKg: number | null;
  bodyweightReps: number | null;
  /** Date of the most recent session. */
  lastDate: string;
};

/**
 * Exercise identity: case- and whitespace-insensitive, so "Back squat" and
 * " back  SQUAT " are the same exercise. No alias merging.
 */
export function normalizeExerciseName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Round to the nearest 0.5 kg. */
export function roundToHalf(kg: number): number {
  return Math.round(kg * 2) / 2;
}

/**
 * Estimated one-rep max (Epley): `weight × (1 + reps / 30)`, rounded to
 * 0.5 kg. A single is its own weight. Null without a weight, or for more
 * than `MAX_E1RM_REPS` reps, where the estimate stops meaning much.
 */
export function estimatedOneRepMax(set: HistorySet): number | null {
  const { reps, weightKg } = set;
  if (weightKg === undefined || weightKg <= 0) return null;
  if (!Number.isInteger(reps) || reps < 1 || reps > MAX_E1RM_REPS) return null;
  if (reps === 1) return roundToHalf(weightKg);
  return roundToHalf(weightKg * (1 + reps / 30));
}

/** "100 kg × 5", "102.5 kg × 1", or "15 reps" for bodyweight. */
export function formatSet(set: HistorySet): string {
  return set.weightKg === undefined
    ? `${set.reps} rep${set.reps === 1 ? "" : "s"}`
    : `${formatKg(set.weightKg)} × ${set.reps}`;
}

/** "102.5 kg" */
export function formatKg(kg: number): string {
  return `${Number(kg.toFixed(2))} kg`;
}

/** Better = higher est. 1RM, then heavier, then more reps; earlier wins a tie. */
function betterSet(a: HistorySet, b: HistorySet): boolean {
  const ea = estimatedOneRepMax(a) ?? -1;
  const eb = estimatedOneRepMax(b) ?? -1;
  if (ea !== eb) return ea > eb;
  const wa = a.weightKg ?? 0;
  const wb = b.weightKg ?? 0;
  if (wa !== wb) return wa > wb;
  return a.reps > b.reps;
}

const maxOf = (values: (number | null)[]): number | null =>
  values.reduce<number | null>((m, v) => (v !== null && (m === null || v > m) ? v : m), null);

/** A value beats the best so far only when there is an earlier one, and strictly. */
const beats = (value: number | null, best: number | null): boolean =>
  value !== null && best !== null && value > best;

type Pending = { workoutId: string; date: string; name: string; sets: HistorySet[] };

/**
 * Every exercise's history from `workouts`, most recently done first.
 * Workouts are taken in date order; on one date, in the order given (pass
 * them oldest-created first), so "earlier" is well defined. An exercise
 * listed twice in a workout is one session.
 */
export function exerciseHistories(
  workouts: readonly HistoryWorkout[],
  today: string,
): ExerciseHistory[] {
  const ordered = workouts
    .map((w, i) => ({ w, i }))
    .filter(({ w }) => w.date <= today && w.structure?.kind === "strength")
    .sort((a, b) => (a.w.date < b.w.date ? -1 : a.w.date > b.w.date ? 1 : a.i - b.i))
    .map(({ w }) => w);

  // key → sessions in order, before records are worked out.
  const byKey = new Map<string, Pending[]>();
  for (const w of ordered) {
    if (w.structure?.kind !== "strength") continue;
    for (const exercise of w.structure.exercises) {
      if (!exercise.done) continue;
      const key = normalizeExerciseName(exercise.name);
      if (!key) continue;
      const sessions = byKey.get(key) ?? [];
      const last = sessions[sessions.length - 1];
      const sets = exercise.sets.map((s) => ({
        reps: s.reps,
        ...(s.weightKg !== undefined && { weightKg: s.weightKg }),
      }));
      if (last?.workoutId === w.id) last.sets.push(...sets);
      else sessions.push({ workoutId: w.id, date: w.date, name: exercise.name.trim(), sets });
      byKey.set(key, sessions);
    }
  }

  const histories: ExerciseHistory[] = [];
  for (const [key, pending] of byKey) {
    let bestE1rm: number | null = null;
    let heaviestKg: number | null = null;
    let bodyweightReps: number | null = null;
    const sessions: ExerciseSession[] = pending.map((p) => {
      const e1rm = maxOf(p.sets.map(estimatedOneRepMax));
      const heaviest = maxOf(p.sets.map((s) => s.weightKg ?? null));
      const bwReps = maxOf(p.sets.map((s) => (s.weightKg === undefined ? s.reps : null)));
      const records: RecordKind[] = [];
      if (beats(e1rm, bestE1rm)) records.push("e1rm");
      if (beats(heaviest, heaviestKg)) records.push("weight");
      if (beats(bwReps, bodyweightReps)) records.push("reps");
      bestE1rm = maxOf([bestE1rm, e1rm]);
      heaviestKg = maxOf([heaviestKg, heaviest]);
      bodyweightReps = maxOf([bodyweightReps, bwReps]);
      const bestSet = p.sets.reduce((best, s) => (betterSet(s, best) ? s : best));
      return {
        workoutId: p.workoutId,
        date: p.date,
        bestSet,
        e1rm,
        heaviestKg: heaviest,
        bodyweightReps: bwReps,
        records,
      };
    });
    const last = pending[pending.length - 1];
    histories.push({
      key,
      name: last.name,
      sessions,
      bestE1rm,
      heaviestKg,
      bodyweightReps,
      lastDate: last.date,
    });
  }

  // Most recent first; on the same day, alphabetical so the order is stable.
  return histories.sort((a, b) =>
    a.lastDate !== b.lastDate ? (a.lastDate < b.lastDate ? 1 : -1) : a.key.localeCompare(b.key),
  );
}

/**
 * Workouts that set a personal record, by id, with the names of the
 * exercises that did, for the "PR" badge on the calendar. With `range`,
 * only workouts dated inside it (inclusive).
 */
export function recordsByWorkout(
  histories: readonly ExerciseHistory[],
  range?: { from: string; to: string },
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const h of histories) {
    for (const s of h.sessions) {
      if (s.records.length === 0) continue;
      if (range && (s.date < range.from || s.date > range.to)) continue;
      (out[s.workoutId] ??= []).push(h.name);
    }
  }
  return out;
}
