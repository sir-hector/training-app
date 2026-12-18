import { dayOfWeekOf, snapToMonday, addDays, isIsoDate } from "@/lib/plan-dates";
import type {
  Availability,
  CurrentState,
  GoalKind,
  TrainingProfile,
} from "@/lib/training-profile/schema";

/**
 * Everything a plan drafter is told: training data, and nothing that
 * identifies the user. Built only by `planDraftRequest`, which copies the
 * fields it needs one by one, so a new field on the profile (or a user id,
 * name, email or event name passed alongside it) never reaches a prompt by
 * accident.
 */
export type PlanDraftRequest = {
  /** Length of the plan. */
  weeks: number;
  goal: {
    kind: GoalKind;
    /** What the user typed as their target, e.g. "sub-4h". */
    target: string | null;
    /**
     * The race the plan ends on: always in its last week. Only its weekday
     * and distance, never its name or date.
     */
    race: { weekday: number; distanceKm: number | null } | null;
  };
  current: {
    experience: CurrentState["experience"];
    running: CurrentState["running"];
    lifts: { name: string; kg: number; reps: number }[];
    limitations: string | null;
  };
  availability: {
    days: { weekday: number; maxMinutes: number | null }[];
    sessions: Availability["sessions"];
    twoPerDay: boolean;
    equipment: Availability["equipment"];
  };
};

/** The race a goal links to; only its date and distance are read. */
export type GoalRace = { date: string; distanceM: number | null };

/** Longest plan an AI drafts, in weeks: long enough for a marathon block, short enough to answer in one go. */
export const AI_PLAN_MAX_WEEKS = 16;
/** Length of a draft without a race to end on. */
export const AI_PLAN_DEFAULT_WEEKS = 8;

/**
 * How long a draft for this goal should be: from next Monday through the
 * race's week (so "End on an event" fits it without starting mid-week), or
 * the default without an upcoming race. Clamped to 1–`AI_PLAN_MAX_WEEKS`.
 */
export function defaultDraftWeeks(race: GoalRace | null, today: string): number {
  if (!race || !isIsoDate(race.date) || race.date < today) return AI_PLAN_DEFAULT_WEEKS;
  const nextMonday = addDays(snapToMonday(today), 7);
  const raceMonday = snapToMonday(race.date);
  const weeks =
    Math.round((Date.parse(raceMonday) - Date.parse(nextMonday)) / (7 * 86_400_000)) + 1;
  return Math.min(AI_PLAN_MAX_WEEKS, Math.max(1, weeks));
}

/**
 * The request for drafting `weeks` weeks from `profile`. `race` is the event
 * the goal links to, if any; a past one is ignored.
 */
export function planDraftRequest(
  profile: TrainingProfile,
  race: GoalRace | null,
  { weeks, today }: { weeks: number; today: string },
): PlanDraftRequest {
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > AI_PLAN_MAX_WEEKS) {
    throw new RangeError(`weeks must be 1–${AI_PLAN_MAX_WEEKS}, got ${weeks}`);
  }
  const { goal, current, availability } = profile;
  const upcoming = goal.kind === "race" && race && race.date >= today ? race : null;
  const running = current.running;
  return {
    weeks,
    goal: {
      kind: goal.kind,
      target: goal.target,
      race: upcoming
        ? {
            weekday: dayOfWeekOf(upcoming.date),
            distanceKm: upcoming.distanceM === null ? null : upcoming.distanceM / 1000,
          }
        : null,
    },
    current: {
      experience: current.experience,
      running: running && {
        weeklyKm: running.weeklyKm,
        recentResult: running.recentResult && {
          distance: running.recentResult.distance,
          timeSeconds: running.recentResult.timeSeconds,
        },
        longestRunKm: running.longestRunKm,
      },
      lifts: current.lifts.map(({ name, kg, reps }) => ({ name, kg, reps })),
      limitations: current.limitations,
    },
    availability: {
      days: availability.days.map(({ weekday, maxMinutes }) => ({ weekday, maxMinutes })),
      sessions: {
        run: availability.sessions.run,
        bike: availability.sessions.bike,
        strength: availability.sessions.strength,
        mobility: availability.sessions.mobility,
      },
      twoPerDay: availability.twoPerDay,
      equipment: availability.equipment,
    },
  };
}
