import { z } from "zod";

/**
 * Workout feedback: what a user reports about one done workout (effort,
 * actual duration, distance, pain, a note). Always optional. Pure: validation and
 * form parsing only, no I/O.
 */

export const FEEDBACK_LIMITS = {
  /** Effort: 1 (very easy) – 10 (maximal). */
  effort: { min: 1, max: 10 },
  /** Actual duration in minutes, at most a day. */
  durationMin: { min: 1, max: 1440 },
  /** Actual distance in metres, at most 1000 km. Entered in km in the form. */
  distanceM: { min: 0, max: 1_000_000 },
  painLocation: { max: 200 },
  note: { max: 2000 },
} as const;

export const EFFORT_VALUES = Array.from(
  { length: FEEDBACK_LIMITS.effort.max - FEEDBACK_LIMITS.effort.min + 1 },
  (_, i) => FEEDBACK_LIMITS.effort.min + i,
);

/** The feedback fields as stored on a workout row. */
export type WorkoutFeedback = {
  effort: number | null;
  actualDurationMin: number | null;
  /** Metres; the form takes kilometres. */
  actualDistanceM: number | null;
  pain: boolean;
  painLocation: string | null;
  feedbackNote: string | null;
};

export const EMPTY_FEEDBACK: WorkoutFeedback = {
  effort: null,
  actualDurationMin: null,
  actualDistanceM: null,
  pain: false,
  painLocation: null,
  feedbackNote: null,
};

/** Trimmed text or null; `undefined` (field absent) is also null. */
const optionalText = (max: number, tooLong: string) =>
  z.preprocess(
    (v) => (typeof v === "string" ? v.trim() || null : (v ?? null)),
    z.string().max(max, tooLong).nullable(),
  );

/** An optional integer from a form field: "" / missing / null → null. */
const optionalInt = (min: number, max: number, message: string) =>
  z.preprocess((v) => {
    if (v === null || v === undefined) return null;
    if (typeof v === "string") {
      const t = v.trim();
      if (t === "") return null;
      return /^-?\d+$/.test(t) ? Number(t) : v;
    }
    return v;
  }, z.number({ message }).int(message).min(min, message).max(max, message).nullable());

const DISTANCE_MESSAGE = `Distance must be between ${FEEDBACK_LIMITS.distanceM.min / 1000} and ${FEEDBACK_LIMITS.distanceM.max / 1000} km`;

/**
 * An optional distance: a number of metres, or a form's kilometres ("12.5",
 * "12,5"; "" / missing / null → null), rounded to whole metres.
 */
const optionalDistanceM = z.preprocess(
  (v) => {
    if (v === null || v === undefined) return null;
    if (typeof v === "string") {
      const t = v.trim().replace(",", ".");
      if (t === "") return null;
      return /^\d+(\.\d+)?$/.test(t) ? Math.round(Number(t) * 1000) : v;
    }
    return v;
  },
  z
    .number({ message: DISTANCE_MESSAGE })
    .int(DISTANCE_MESSAGE)
    .min(FEEDBACK_LIMITS.distanceM.min, DISTANCE_MESSAGE)
    .max(FEEDBACK_LIMITS.distanceM.max, DISTANCE_MESSAGE)
    .nullable(),
);

export const workoutFeedbackSchema = z
  .object({
    effort: optionalInt(
      FEEDBACK_LIMITS.effort.min,
      FEEDBACK_LIMITS.effort.max,
      `Effort must be between ${FEEDBACK_LIMITS.effort.min} and ${FEEDBACK_LIMITS.effort.max}`,
    ),
    actualDurationMin: optionalInt(
      FEEDBACK_LIMITS.durationMin.min,
      FEEDBACK_LIMITS.durationMin.max,
      `Duration must be between ${FEEDBACK_LIMITS.durationMin.min} and ${FEEDBACK_LIMITS.durationMin.max} minutes`,
    ),
    actualDistanceM: optionalDistanceM,
    pain: z.preprocess((v) => v === true || v === "true" || v === "on", z.boolean()),
    painLocation: optionalText(FEEDBACK_LIMITS.painLocation.max, "Location is too long"),
    feedbackNote: optionalText(FEEDBACK_LIMITS.note.max, "Note is too long"),
  })
  // Pain off forces location null: a stale location must never survive
  // switching pain off.
  .transform((f): WorkoutFeedback => ({ ...f, painLocation: f.pain ? f.painLocation : null }));

export type FeedbackFieldErrors = Partial<Record<keyof WorkoutFeedback, string>>;

export type ParsedFeedbackForm =
  | { ok: true; data: WorkoutFeedback }
  | { ok: false; message: string; fieldErrors: FeedbackFieldErrors };

/** Field names as submitted by the feedback section of the workout dialog. */
export const FEEDBACK_FIELDS = {
  effort: "effort",
  actualDurationMin: "actualDurationMin",
  /** Kilometres, parsed to `actualDistanceM` in metres. */
  actualDistanceKm: "actualDistanceKm",
  pain: "pain",
  painLocation: "painLocation",
  feedbackNote: "feedbackNote",
} as const;

/**
 * Parse the feedback fields out of a submitted form. Every field is optional;
 * an all-empty form parses to `EMPTY_FEEDBACK` (clearing feedback is allowed).
 */
export function parseFeedbackForm(formData: FormData): ParsedFeedbackForm {
  const get = (name: string) => {
    const v = formData.get(name);
    return typeof v === "string" ? v : null;
  };
  const parsed = workoutFeedbackSchema.safeParse({
    effort: get(FEEDBACK_FIELDS.effort),
    actualDurationMin: get(FEEDBACK_FIELDS.actualDurationMin),
    actualDistanceM: get(FEEDBACK_FIELDS.actualDistanceKm),
    pain: get(FEEDBACK_FIELDS.pain),
    painLocation: get(FEEDBACK_FIELDS.painLocation),
    feedbackNote: get(FEEDBACK_FIELDS.feedbackNote),
  });
  if (parsed.success) return { ok: true, data: parsed.data };

  const flat = z.flattenError(parsed.error);
  const fieldErrors: FeedbackFieldErrors = {};
  for (const [key, messages] of Object.entries(flat.fieldErrors)) {
    const first = (messages as string[] | undefined)?.[0];
    if (first) fieldErrors[key as keyof WorkoutFeedback] = first;
  }
  return { ok: false, message: "Please fix the highlighted fields.", fieldErrors };
}

/** True when any feedback field is set. */
export function hasFeedback(f: WorkoutFeedback): boolean {
  return (
    f.effort !== null ||
    f.actualDurationMin !== null ||
    f.actualDistanceM !== null ||
    f.pain ||
    f.painLocation !== null ||
    f.feedbackNote !== null
  );
}

/**
 * Training load of one workout: effort × actual duration in minutes. Null
 * unless both are reported, so a half-filled workout doesn't count as zero.
 */
export function trainingLoad(
  f: Pick<WorkoutFeedback, "effort" | "actualDurationMin">,
): number | null {
  if (f.effort === null || f.actualDurationMin === null) return null;
  return f.effort * f.actualDurationMin;
}

/** "10.5 km": metres as kilometres, at most two decimals, trailing zeros dropped. */
export function formatDistanceKm(metres: number): string {
  return `${formatKm(metres)} km`;
}

/** Metres as a kilometre number for an input: "10.5", "0.25", "21.1". */
export function formatKm(metres: number): string {
  return String(Math.round(metres / 10) / 100);
}
