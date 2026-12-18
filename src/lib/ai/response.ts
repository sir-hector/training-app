import { z } from "zod";
import type { Sport } from "@/lib/training-profile/schema";
import { STRUCTURE_LIMITS, workoutStructureSchema } from "@/lib/workout-structure";
import type { WorkoutType } from "@/lib/workout-types";
import { AI_PLAN_MAX_WEEKS } from "./request";

/**
 * The reply a plan drafter must give, twice over: a Zod schema that checks
 * it (with the app's own workout-structure schema), and a JSON Schema that
 * tells the model its shape. The JSON Schema keeps to the keywords Gemini's
 * structured output accepts (see `JSON_SCHEMA_KEYWORDS`); the Zod schema and
 * `validateDraft` are what count.
 */

/** The workout types a drafted session may have, each counted in one profile sport. */
export const SPORT_OF_TYPE = {
  run: "run",
  long_run: "run",
  tempo: "run",
  interval: "run",
  bike: "bike",
  strength: "strength",
  gym: "strength",
  mobility: "mobility",
} as const satisfies Partial<Record<WorkoutType, Sport>>;

export type DraftWorkoutType = keyof typeof SPORT_OF_TYPE;
export const DRAFT_WORKOUT_TYPES = Object.keys(SPORT_OF_TYPE) as DraftWorkoutType[];

export const DRAFT_LIMITS = {
  durationMin: { min: 5, max: 600 },
  notesMaxLength: 300,
  sessionsPerWeek: 14,
} as const;

export const draftSessionSchema = z.object({
  /** 0 = Monday … 6 = Sunday. */
  weekday: z.int().min(0).max(6),
  type: z.enum(DRAFT_WORKOUT_TYPES as [DraftWorkoutType, ...DraftWorkoutType[]]),
  /** Planned length of the whole session. */
  durationMin: z.int().min(DRAFT_LIMITS.durationMin.min).max(DRAFT_LIMITS.durationMin.max),
  notes: z.string().trim().max(DRAFT_LIMITS.notesMaxLength),
  structure: workoutStructureSchema.nullable().optional(),
});

export const draftReplySchema = z.object({
  weeks: z
    .array(
      z.object({
        /** 1-based. */
        week: z.int().min(1).max(AI_PLAN_MAX_WEEKS),
        sessions: z.array(draftSessionSchema).max(DRAFT_LIMITS.sessionsPerWeek),
      }),
    )
    .min(1)
    .max(AI_PLAN_MAX_WEEKS),
});

export type DraftReply = z.infer<typeof draftReplySchema>;
export type DraftSession = z.infer<typeof draftSessionSchema>;

// ---------------------------------------------------------------------------
// JSON Schema for the model
// ---------------------------------------------------------------------------

/**
 * The JSON Schema keywords the model's schema may use: the part of Gemini's
 * structured output that keeps it small. Gemini compiles the schema into a
 * state machine and refuses one with too many states ("too many states for
 * serving"); numeric bounds (`minimum`/`maximum`) and array lengths
 * (`minItems`/`maxItems`), nested three deep, are what blow it up. So the
 * limits are told in descriptions here and enforced by the Zod schema.
 */
export const JSON_SCHEMA_KEYWORDS = new Set([
  "type",
  "description",
  "enum",
  "items",
  "anyOf",
  "properties",
  "required",
]);

const L = STRUCTURE_LIMITS;
const int = (description: string) => ({ type: "integer", description });
const pace = { type: "string", description: 'Pace per km as "m:ss", e.g. "5:30".' };

const strengthJson = {
  type: "object",
  description: "Exercises with sets, for gym and strength sessions.",
  properties: {
    kind: { type: "string", enum: ["strength"] },
    exercises: {
      type: "array",
      description: "1 to 12 exercises.",
      items: {
        type: "object",
        properties: {
          name: { type: "string", description: "Exercise name, e.g. Back squat." },
          sets: {
            type: "array",
            description: "1 to 10 sets.",
            items: {
              type: "object",
              properties: {
                reps: int("Reps in the set, 1 to 100."),
                weightKg: {
                  type: "number",
                  description: `Weight in kg, 1 to ${L.weightKg}. Leave out for bodyweight exercises.`,
                },
              },
              required: ["reps"],
            },
          },
        },
        required: ["name", "sets"],
      },
    },
  },
  required: ["kind", "exercises"],
};

const intervalsJson = {
  type: "object",
  description: "Warm-up, repeats and cool-down, for interval and tempo sessions.",
  properties: {
    kind: { type: "string", enum: ["intervals"] },
    warmupMin: int("Warm-up in minutes, 1 to 60."),
    repeats: {
      type: "array",
      description: "1 to 6 blocks of repeats.",
      items: {
        type: "object",
        description: "Each block needs distanceM or durationS.",
        properties: {
          count: int("How many reps, 1 to 50."),
          distanceM: int("Distance of one rep in metres, up to 20000."),
          durationS: int("Time of one rep in seconds, up to 7200."),
          targetPace: pace,
          restS: int("Rest after each rep in seconds, up to 1800."),
        },
        required: ["count"],
      },
    },
    cooldownMin: int("Cool-down in minutes, 1 to 60."),
  },
  required: ["kind", "repeats"],
};

const enduranceJson = {
  type: "object",
  description: "A steady session (runs, long runs, rides): durationMin and/or distanceKm.",
  properties: {
    kind: { type: "string", enum: ["endurance"] },
    distanceKm: { type: "number", description: "Distance in km, 0.5 to 300." },
    durationMin: int("Duration in minutes, 5 to 600."),
    targetPace: pace,
  },
  required: ["kind"],
};

/** The reply's shape, for the model's structured output. */
export const DRAFT_REPLY_JSON_SCHEMA = {
  type: "object",
  properties: {
    weeks: {
      type: "array",
      description: `One entry per week, 1 to ${AI_PLAN_MAX_WEEKS}.`,
      items: {
        type: "object",
        properties: {
          week: int("1-based week number."),
          sessions: {
            type: "array",
            description: `The week's sessions, at most ${DRAFT_LIMITS.sessionsPerWeek}.`,
            items: {
              type: "object",
              properties: {
                weekday: int("0 = Monday … 6 = Sunday."),
                type: { type: "string", enum: DRAFT_WORKOUT_TYPES },
                durationMin: int(
                  `Planned length of the whole session in minutes, ${DRAFT_LIMITS.durationMin.min} to ${DRAFT_LIMITS.durationMin.max}.`,
                ),
                notes: {
                  type: "string",
                  description: `One or two short sentences for the athlete: purpose and effort. At most ${DRAFT_LIMITS.notesMaxLength} characters.`,
                },
                structure: {
                  description:
                    "strength for gym/strength, intervals for interval/tempo, endurance for run/long_run/bike; leave out for mobility.",
                  anyOf: [strengthJson, intervalsJson, enduranceJson],
                },
              },
              required: ["weekday", "type", "durationMin", "notes"],
            },
          },
        },
        required: ["week", "sessions"],
      },
    },
  },
  required: ["weeks"],
} as const;
