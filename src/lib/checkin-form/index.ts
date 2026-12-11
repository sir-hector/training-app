import { z } from "zod";
import { CHECKIN_WEIGHT_MAX_KG, CHECKIN_WEIGHT_MIN_KG } from "@/db/schema";
import type { CheckinScale, CheckinValues } from "@/lib/checkins-repo";

/**
 * The daily check-in form: field definitions shared by the dialog and the
 * server action, and server-side parsing. Pure: no I/O.
 */

export const CHECKIN_SCALES = ["sleep", "energy", "soreness"] as const;
export type CheckinScaleKey = (typeof CHECKIN_SCALES)[number];

export const SCALE_VALUES: readonly CheckinScale[] = [1, 2, 3, 4, 5];

/** Label per scale point, index 0 = 1. Shown on the five buttons and in charts. */
export const SCALE_LABELS: Record<
  CheckinScaleKey,
  readonly [string, string, string, string, string]
> = {
  sleep: ["Poor", "Fair", "OK", "Good", "Great"],
  energy: ["Drained", "Low", "OK", "Good", "Great"],
  soreness: ["None", "Slight", "Some", "Sore", "Very sore"],
};

export const SCALE_META: Record<CheckinScaleKey, { label: string; low: string; high: string }> = {
  sleep: { label: "Sleep", low: "poor", high: "great" },
  energy: { label: "Energy", low: "drained", high: "great" },
  soreness: { label: "Soreness", low: "none", high: "very sore" },
};

export const EMPTY_CHECKIN: CheckinValues = {
  weightKg: null,
  sleep: null,
  energy: null,
  soreness: null,
};

export function hasAnyValue(values: CheckinValues): boolean {
  return (
    values.weightKg !== null ||
    values.sleep !== null ||
    values.energy !== null ||
    values.soreness !== null
  );
}

export type CheckinFieldErrors = Partial<
  Record<"date" | "weightKg" | CheckinScaleKey | "form", string>
>;

export type CheckinFormError = {
  status: "error";
  message: string;
  fieldErrors?: CheckinFieldErrors;
};

export type ParsedCheckinForm =
  | { ok: true; data: { date: string; values: CheckinValues } }
  | { ok: false; error: CheckinFormError };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** "" and missing mean "not recorded". Form values arrive as strings. */
const blankToNull = (v: unknown) =>
  v === undefined || v === null || (typeof v === "string" && v.trim() === "") ? null : v;

const scale = z.preprocess(
  blankToNull,
  z
    .union([z.null(), z.coerce.number({ message: "Pick 1 to 5" })])
    .refine((v) => v === null || (Number.isInteger(v) && v >= 1 && v <= 5), "Pick 1 to 5"),
) as unknown as z.ZodType<CheckinScale | null>;

const weight = z.preprocess(
  blankToNull,
  z
    .union([z.null(), z.coerce.number({ message: "Enter a number" })])
    .refine((v) => v === null || Number.isFinite(v), "Enter a number")
    .refine(
      (v) => v === null || (v >= CHECKIN_WEIGHT_MIN_KG && v <= CHECKIN_WEIGHT_MAX_KG),
      `Weight must be between ${CHECKIN_WEIGHT_MIN_KG} and ${CHECKIN_WEIGHT_MAX_KG} kg`,
    )
    // The column stores one decimal; round here so what's shown is what's saved.
    .transform((v) => (v === null ? null : Math.round(v * 10) / 10)),
);

export const checkinFormSchema = z.object({
  date: z.string().regex(ISO_DATE, "Invalid date"),
  weightKg: weight,
  sleep: scale,
  energy: scale,
  soreness: scale,
});

export type CheckinFormInput = {
  date: unknown;
  weightKg?: unknown;
  sleep?: unknown;
  energy?: unknown;
  soreness?: unknown;
};

/**
 * Validate a submitted check-in. Blank fields are "not recorded"; at least
 * one value is required. Does not check the date against today: the caller
 * knows the user's timezone.
 */
export function parseCheckinForm(input: CheckinFormInput): ParsedCheckinForm {
  const parsed = checkinFormSchema.safeParse(input);
  if (!parsed.success) {
    const flat = z.flattenError(parsed.error);
    const fieldErrors: CheckinFieldErrors = {};
    for (const [key, messages] of Object.entries(flat.fieldErrors)) {
      const first = (messages as string[] | undefined)?.[0];
      if (first) fieldErrors[key as keyof CheckinFieldErrors] = first;
    }
    return {
      ok: false,
      error: { status: "error", message: "Please fix the highlighted fields.", fieldErrors },
    };
  }
  const { date, ...values } = parsed.data;
  if (!hasAnyValue(values)) {
    return {
      ok: false,
      error: {
        status: "error",
        message: "Record at least one value.",
        fieldErrors: { form: "Record at least one value." },
      },
    };
  }
  return { ok: true, data: { date, values } };
}
