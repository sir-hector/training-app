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

/** The JSON Schema keywords Gemini's structured output supports (a subset of the spec). */
export const JSON_SCHEMA_KEYWORDS = new Set([
  "type",
  "format",
  "title",
  "description",
  "enum",
  "items",
  "minItems",
  "maxItems",
  "minimum",
  "maximum",
  "anyOf",
  "properties",
  "additionalProperties",
  "required",
]);

const L = STRUCTURE_LIMITS;
const int = (minimum: number, maximum: number, description?: string) => ({
  type: "integer",
  minimum,
  maximum,
  ...(description ? { description } : {}),
});
const pace = { type: "string", description: 'Pace per km as "m:ss", e.g. "5:30".' };

const strengthJson = {
  type: "object",
  description: "Exercises with sets, for gym and strength sessions.",
  properties: {
    kind: { type: "string", enum: ["strength"] },
    exercises: {
      type: "array",
      minItems: 1,
      maxItems: 12,
      items: {
        type: "object",
        properties: {
          name: { type: "string", description: "Exercise name, e.g. Back squat." },
          sets: {
            type: "array",
            minItems: 1,
            maxItems: 10,
            items: {
              type: "object",
              properties: {
                reps: int(1, 100),
                weightKg: {
                  type: "number",
                  minimum: 1,
                  maximum: L.weightKg,
                  description: "Leave out for bodyweight exercises.",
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
    warmupMin: int(1, 60),
    repeats: {
      type: "array",
      minItems: 1,
      maxItems: 6,
      items: {
        type: "object",
        description: "Each repeat needs distanceM or durationS.",
        properties: {
          count: int(1, 50),
          distanceM: int(1, 20_000, "Distance of one rep, in metres."),
          durationS: int(1, 7_200, "Time of one rep, in seconds."),
          targetPace: pace,
          restS: int(1, 1_800, "Rest after each rep, in seconds."),
        },
        required: ["count"],
      },
    },
    cooldownMin: int(1, 60),
  },
  required: ["kind", "repeats"],
};

const enduranceJson = {
  type: "object",
  description: "A steady session (runs, long runs, rides): durationMin and/or distanceKm.",
  properties: {
    kind: { type: "string", enum: ["endurance"] },
    distanceKm: { type: "number", minimum: 0.5, maximum: 300 },
    durationMin: int(5, 600),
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
      minItems: 1,
      maxItems: AI_PLAN_MAX_WEEKS,
      items: {
        type: "object",
        properties: {
          week: int(1, AI_PLAN_MAX_WEEKS, "1-based week number."),
          sessions: {
            type: "array",
            maxItems: DRAFT_LIMITS.sessionsPerWeek,
            items: {
              type: "object",
              properties: {
                weekday: int(0, 6, "0 = Monday … 6 = Sunday."),
                type: { type: "string", enum: DRAFT_WORKOUT_TYPES },
                durationMin: int(
                  DRAFT_LIMITS.durationMin.min,
                  DRAFT_LIMITS.durationMin.max,
                  "Planned length of the whole session, in minutes.",
                ),
                notes: {
                  type: "string",
                  description: "One or two short sentences for the athlete: purpose and effort.",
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
