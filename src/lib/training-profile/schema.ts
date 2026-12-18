import { z } from "zod";
import type { WorkoutType } from "@/lib/workout-types";

/**
 * The training profile (see CONTEXT.md, "Training profile"): a user's goal,
 * where they are now, and when and what they can train. Pure: no I/O, so
 * the questionnaire, the server actions, the database read and the AI plan
 * drafter all share this one schema and its types.
 *
 * Health data, but never body weight: that stays in daily check-ins, under
 * weight sharing.
 */

// ---------------------------------------------------------------------------
// Choices
// ---------------------------------------------------------------------------

export const GOAL_KINDS = ["race", "strength", "general_fitness", "weight_loss"] as const;
export type GoalKind = (typeof GOAL_KINDS)[number];
export const GOAL_KIND_LABEL: Record<GoalKind, string> = {
  race: "Race",
  strength: "Get stronger",
  general_fitness: "General fitness",
  weight_loss: "Lose weight",
};

export const EXPERIENCE_LEVELS = ["beginner", "intermediate", "advanced"] as const;
export type ExperienceLevel = (typeof EXPERIENCE_LEVELS)[number];
export const EXPERIENCE_LABEL: Record<ExperienceLevel, string> = {
  beginner: "Beginner",
  intermediate: "Intermediate",
  advanced: "Advanced",
};

export const RACE_DISTANCES = ["5k", "10k", "half", "marathon"] as const;
export type RaceDistance = (typeof RACE_DISTANCES)[number];
export const RACE_DISTANCE_LABEL: Record<RaceDistance, string> = {
  "5k": "5 km",
  "10k": "10 km",
  half: "Half marathon",
  marathon: "Marathon",
};
/** Each distance in metres, for whoever needs a pace. */
export const RACE_DISTANCE_M: Record<RaceDistance, number> = {
  "5k": 5000,
  "10k": 10000,
  half: 21097,
  marathon: 42195,
};

/** The sports a week of sessions is planned in. */
export const SPORTS = ["run", "bike", "strength", "mobility"] as const;
export type Sport = (typeof SPORTS)[number];
export const SPORT_LABEL: Record<Sport, string> = {
  run: "Run",
  bike: "Bike",
  strength: "Strength",
  mobility: "Mobility",
};
/** The workout type a session of each sport becomes on the calendar. */
export const SPORT_WORKOUT_TYPE: Record<Sport, WorkoutType> = {
  run: "run",
  bike: "bike",
  strength: "strength",
  mobility: "mobility",
};

export const EQUIPMENT = ["gym", "home", "none"] as const;
export type Equipment = (typeof EQUIPMENT)[number];
export const EQUIPMENT_LABEL: Record<Equipment, string> = {
  gym: "Gym",
  home: "Home (dumbbells, kettlebells)",
  none: "None",
};

/** 0 = Monday … 6 = Sunday, as plan days count them. */
export const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;
export const WEEKDAY_LABEL = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

export const PROFILE_LIMITS = {
  targetMaxLength: 120,
  limitationsMaxLength: 500,
  maxLifts: 5,
  liftNameMaxLength: 40,
  weeklyKm: { min: 0, max: 500 },
  longestRunKm: { min: 0, max: 300 },
  /** A recent race result, in seconds: one minute to a day. */
  resultSeconds: { min: 60, max: 24 * 60 * 60 },
  liftKg: { min: 0, max: 500 },
  liftReps: { min: 1, max: 100 },
  sessionMinutes: { min: 10, max: 600 },
  sessionsPerSport: { min: 0, max: 14 },
} as const;

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

const L = PROFILE_LIMITS;

/** Trimmed, at most `max` characters; empty becomes null. */
const optionalText = (max: number, message: string) =>
  z
    .string()
    .trim()
    .max(max, message)
    .nullable()
    .transform((v) => v || null);

const numberIn = (range: { min: number; max: number }, message: string) =>
  z.number({ error: message }).min(range.min, message).max(range.max, message);

const intIn = (range: { min: number; max: number }, message: string) =>
  z.int({ error: message }).min(range.min, message).max(range.max, message);

export const goalSchema = z
  .object({
    kind: z.enum(GOAL_KINDS, { error: "Pick a goal" }),
    /** One of the user's events (a race goal only). */
    eventId: z.uuid({ error: "Pick one of your events" }).nullable(),
    /** e.g. "sub-4h", "100 kg squat". */
    target: optionalText(L.targetMaxLength, `Keep the target to ${L.targetMaxLength} characters`),
  })
  .superRefine((goal, ctx) => {
    if (goal.eventId !== null && goal.kind !== "race") {
      ctx.addIssue({ code: "custom", path: ["eventId"], message: "Only a race links to an event" });
    }
  });

const recentResultSchema = z.object({
  distance: z.enum(RACE_DISTANCES, { error: "Pick the distance" }),
  timeSeconds: intIn(L.resultSeconds, "Enter the time as h:mm:ss or mm:ss"),
});

export const runningSchema = z
  .object({
    weeklyKm: numberIn(
      L.weeklyKm,
      `Weekly km must be ${L.weeklyKm.min}–${L.weeklyKm.max}`,
    ).nullable(),
    recentResult: recentResultSchema.nullable(),
    longestRunKm: numberIn(
      L.longestRunKm,
      `Longest run must be ${L.longestRunKm.min}–${L.longestRunKm.max} km`,
    ).nullable(),
  })
  // Nothing filled in is the same as skipping the section.
  .transform((r) =>
    r.weeklyKm === null && r.recentResult === null && r.longestRunKm === null ? null : r,
  );

export const liftSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Name the lift")
    .max(L.liftNameMaxLength, `Keep the name to ${L.liftNameMaxLength} characters`),
  kg: numberIn(L.liftKg, `Weight must be ${L.liftKg.min}–${L.liftKg.max} kg`),
  reps: intIn(L.liftReps, `Reps must be ${L.liftReps.min}–${L.liftReps.max}`),
});

export const currentStateSchema = z.object({
  experience: z.enum(EXPERIENCE_LEVELS, { error: "Pick your experience" }),
  /** Null when the user skipped the running section. */
  running: runningSchema.nullable(),
  /** Rough current bests; empty when the user skipped the strength section. */
  lifts: z.array(liftSchema).max(L.maxLifts, `Add at most ${L.maxLifts} lifts`),
  /** Injuries and the like. */
  limitations: optionalText(
    L.limitationsMaxLength,
    `Keep limitations to ${L.limitationsMaxLength} characters`,
  ),
});

const sessionCount = intIn(
  L.sessionsPerSport,
  `Sessions must be ${L.sessionsPerSport.min}–${L.sessionsPerSport.max}`,
);

export const availabilitySchema = z
  .object({
    /** The weekdays the user can train, each with an optional longest session. */
    days: z
      .array(
        z.object({
          weekday: z.int().min(0).max(6),
          maxMinutes: intIn(
            L.sessionMinutes,
            `Minutes must be ${L.sessionMinutes.min}–${L.sessionMinutes.max}`,
          ).nullable(),
        }),
      )
      .min(1, "Pick at least one day")
      .max(7)
      .refine((days) => new Set(days.map((d) => d.weekday)).size === days.length, {
        message: "Each day once",
      })
      .transform((days) => [...days].sort((a, b) => a.weekday - b.weekday)),
    /** Sessions per week in each sport. */
    sessions: z.object({
      run: sessionCount,
      bike: sessionCount,
      strength: sessionCount,
      mobility: sessionCount,
    }),
    /** Whether two sessions on one day are fine. */
    twoPerDay: z.boolean(),
    equipment: z.enum(EQUIPMENT, { error: "Pick your equipment" }),
  })
  .superRefine((a, ctx) => {
    const total = totalSessions(a.sessions);
    if (total === 0) {
      ctx.addIssue({ code: "custom", path: ["sessions"], message: "Plan at least one session" });
      return;
    }
    const fit = maxSessions(a.days.length, a.twoPerDay);
    if (total > fit) {
      ctx.addIssue({ code: "custom", path: ["sessions"], message: tooManySessions(a, total) });
    }
  });

export const trainingProfileSchema = z.object({
  goal: goalSchema,
  current: currentStateSchema,
  availability: availabilitySchema,
});

/** A complete, valid training profile: what's stored and what the plan drafter reads. */
export type TrainingProfile = z.output<typeof trainingProfileSchema>;
export type TrainingProfileInput = z.input<typeof trainingProfileSchema>;
export type Goal = TrainingProfile["goal"];
export type CurrentState = TrainingProfile["current"];
export type RunningState = NonNullable<CurrentState["running"]>;
export type Lift = CurrentState["lifts"][number];
export type Availability = TrainingProfile["availability"];
export type SessionsPerWeek = Availability["sessions"];

/** The questionnaire's steps, each validated on its own before moving on. */
export const SECTION_SCHEMAS = {
  goal: goalSchema,
  current: currentStateSchema,
  availability: availabilitySchema,
} as const;

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

export function totalSessions(sessions: SessionsPerWeek): number {
  return SPORTS.reduce((sum, s) => sum + sessions[s], 0);
}

/** How many sessions a week fit on `days` days: one a day, or two if that's fine. */
export function maxSessions(days: number, twoPerDay: boolean): number {
  return days * (twoPerDay ? 2 : 1);
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function tooManySessions(a: { days: unknown[]; twoPerDay: boolean }, total: number): string {
  const days = plural(a.days.length, "day", "days");
  const fit = plural(maxSessions(a.days.length, a.twoPerDay), "session", "sessions");
  const advice = a.twoPerDay
    ? "Pick more days or fewer sessions."
    : "Pick more days, fewer sessions, or allow two sessions a day.";
  return `${plural(total, "session", "sessions")} don't fit: ${days} fit ${fit}. ${advice}`;
}

/** Field errors keyed by their dotted path ("availability.sessions"), the first per field. */
export function profileFieldErrors(error: z.ZodError): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".");
    errors[key] ??= issue.message;
  }
  return errors;
}

/** Parse a stored profile; null when it no longer fits the schema. */
export function parseStoredProfile(value: unknown): TrainingProfile | null {
  const parsed = trainingProfileSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
