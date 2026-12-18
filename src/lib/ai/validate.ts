import { SPORTS, SPORT_LABEL, WEEKDAY_LABEL, type Sport } from "@/lib/training-profile/schema";
import { parseStructure, type WorkoutStructure } from "@/lib/workout-structure";
import { structureKindOf, type WorkoutType } from "@/lib/workout-types";
import type { PlanDraftRequest } from "./request";
import { SPORT_OF_TYPE, draftReplySchema, type DraftSession } from "./response";

/** A plan day as drafted, ready for `plansRepo`. */
export type DraftedPlanDay = {
  /** 0-based. */
  weekIndex: number;
  /** 0 = Monday … 6 = Sunday. */
  dayOfWeek: number;
  type: WorkoutType;
  notes: string | null;
  structure: WorkoutStructure | null;
};

export type DraftedPlan = { weeks: number; days: DraftedPlanDay[] };

export type ValidatedDraft = { ok: true; plan: DraftedPlan } | { ok: false; errors: string[] };

/** At most this many problems go back to the model; the first ones are enough to fix. */
const MAX_ERRORS = 20;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Week 2, Tuesday run" */
function where(week: number, s: Pick<DraftSession, "weekday" | "type">): string {
  return `Week ${week}, ${WEEKDAY_LABEL[s.weekday]} ${s.type}`;
}

/** The notes a plan day gets: the session's length first, then the drafter's words. */
export function planDayNotes(s: Pick<DraftSession, "durationMin" | "notes">): string {
  const notes = s.notes.trim();
  return notes ? `About ${s.durationMin} min. ${notes}` : `About ${s.durationMin} min.`;
}

/**
 * Check a drafter's reply (raw text) against the request: the shape and
 * workout structures parse with the app's schemas, every session is on an
 * available weekday, each week has the profile's sessions per sport, and
 * each day fits its session limit. A race week may hold fewer sessions,
 * none on or after race day.
 *
 * The errors are plain sentences, written to be sent back to the model.
 */
export function validateDraft(text: string, request: PlanDraftRequest): ValidatedDraft {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, errors: ["The reply wasn't valid JSON. Reply with the JSON object only."] };
  }
  const parsed = draftReplySchema.safeParse(json);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues
        .slice(0, MAX_ERRORS)
        .map((i) => `${i.path.join(".") || "reply"}: ${i.message}`),
    };
  }

  const errors: string[] = [];
  const { weeks } = parsed.data;
  const n = request.weeks;
  const numbers = weeks.map((w) => w.week).sort((a, b) => a - b);
  if (numbers.length !== n || numbers.some((week, i) => week !== i + 1)) {
    errors.push(`Give exactly ${plural(n, "week")}, numbered 1 to ${n}, each once.`);
  }

  const { availability, goal } = request;
  const maxMinutes = new Map(availability.days.map((d) => [d.weekday, d.maxMinutes]));
  const perDay = availability.twoPerDay ? 2 : 1;
  const race = goal.race;
  const days: DraftedPlanDay[] = [];

  for (const { week, sessions } of weeks) {
    const raceWeek = race !== null && week === n;
    const counts: Record<Sport, number> = { run: 0, bike: 0, strength: 0, mobility: 0 };
    const byDay = new Map<number, DraftSession[]>();

    for (const s of sessions) {
      counts[SPORT_OF_TYPE[s.type]] += 1;
      if (!maxMinutes.has(s.weekday)) {
        errors.push(`${where(week, s)}: the athlete can't train on ${WEEKDAY_LABEL[s.weekday]}.`);
      }
      if (raceWeek && s.weekday >= race.weekday) {
        errors.push(
          `${where(week, s)}: the race is on ${WEEKDAY_LABEL[race.weekday]} of week ${n}; plan nothing on or after race day.`,
        );
      }
      const kind = structureKindOf(s.type);
      const structure = parseStructure(s.structure ?? null, kind);
      if (!structure.ok) {
        const detail = Object.entries(structure.errors)
          .map(([path, message]) => (path ? `${path}: ${message}` : message))
          .join("; ");
        errors.push(`${where(week, s)}: structure: ${detail}`);
      } else if (kind !== null && structure.structure === null) {
        errors.push(`${where(week, s)}: add a "${kind}" structure.`);
      }
      byDay.set(s.weekday, [...(byDay.get(s.weekday) ?? []), s]);
      days.push({
        weekIndex: week - 1,
        dayOfWeek: s.weekday,
        type: s.type,
        notes: planDayNotes(s),
        structure: structure.ok ? structure.structure : null,
      });
    }

    for (const [weekday, onDay] of byDay) {
      if (onDay.length > perDay) {
        errors.push(
          `Week ${week}, ${WEEKDAY_LABEL[weekday]}: ${plural(onDay.length, "session")}, but at most ${perDay} a day.`,
        );
      }
      const limit = maxMinutes.get(weekday);
      const total = onDay.reduce((sum, s) => sum + s.durationMin, 0);
      if (limit && total > limit) {
        errors.push(
          `Week ${week}, ${WEEKDAY_LABEL[weekday]}: ${total} min planned, but at most ${limit} min that day.`,
        );
      }
    }

    for (const sport of SPORTS) {
      const want = availability.sessions[sport];
      const got = counts[sport];
      if (raceWeek ? got > want : got !== want) {
        const label = SPORT_LABEL[sport].toLowerCase();
        errors.push(
          raceWeek
            ? `Week ${week} (race week): ${plural(got, `${label} session`)}, at most ${want}.`
            : `Week ${week}: ${plural(got, `${label} session`)}, the athlete asked for exactly ${want}.`,
        );
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors: errors.slice(0, MAX_ERRORS) };
  days.sort((a, b) => a.weekIndex - b.weekIndex || a.dayOfWeek - b.dayOfWeek);
  return { ok: true, plan: { weeks: n, days } };
}
