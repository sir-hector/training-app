import { z } from "zod";
import { isIsoDate } from "@/lib/plan-dates";
import {
  EVENT_DISTANCE_M,
  EVENT_KINDS,
  EVENT_NAME_MAX_LENGTH,
  EVENT_NOTES_MAX_LENGTH,
  kindTakesDistance,
  type EventKind,
} from "./kinds";

/**
 * Server-side parsing of the event form. Pure: no I/O, so the server
 * actions stay thin and the rules are unit-tested.
 */

/** Everything an event's owner can set. */
export type EventFields = {
  /** "YYYY-MM-DD" */
  date: string;
  name: string;
  kind: EventKind;
  /** Metres; only ever set on a race. */
  distanceM: number | null;
  notes: string | null;
};

export type EventFieldErrors = Partial<Record<keyof EventFields, string>>;

export type EventFormError = {
  status: "error";
  message: string;
  fieldErrors?: EventFieldErrors;
};

const DISTANCE_MESSAGE = `Distance must be between ${EVENT_DISTANCE_M.min / 1000} and ${EVENT_DISTANCE_M.max / 1000} km`;

const schema = z.object({
  date: z.string().refine((v) => isIsoDate(v), "Pick a date"),
  name: z
    .string()
    .trim()
    .min(1, "Give the event a name")
    .max(EVENT_NAME_MAX_LENGTH, `Keep the name to ${EVENT_NAME_MAX_LENGTH} characters`),
  kind: z.enum(EVENT_KINDS, { message: "Pick a kind" }),
  distanceKm: z.string().trim(),
  notes: z.string().trim().max(EVENT_NOTES_MAX_LENGTH, "Notes are too long"),
});

/** "42.195" or "42,195" → 42195 metres; "" → null; anything else → NaN. */
export function parseDistanceKm(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  if (!/^\d+([.,]\d+)?$/.test(trimmed)) return Number.NaN;
  return Math.round(Number(trimmed.replace(",", ".")) * 1000);
}

const text = (v: FormDataEntryValue | null | undefined) => (typeof v === "string" ? v : "");

/**
 * Validate the form's `date`, `name`, `kind`, `distanceKm` and `notes`.
 * The distance is kept only for a race: any other kind drops it, so
 * switching a race to a test clears its distance.
 */
export function parseEventForm(
  input: Record<"date" | "name" | "kind" | "distanceKm" | "notes", FormDataEntryValue | null>,
): { ok: true; data: EventFields } | { ok: false; error: EventFormError } {
  const parsed = schema.safeParse({
    date: text(input.date),
    name: text(input.name),
    kind: input.kind ?? undefined,
    distanceKm: text(input.distanceKm),
    notes: text(input.notes),
  });
  const fieldErrors: EventFieldErrors = {};
  if (!parsed.success) {
    for (const [key, messages] of Object.entries(z.flattenError(parsed.error).fieldErrors)) {
      const first = (messages as string[] | undefined)?.[0];
      if (!first) continue;
      fieldErrors[key === "distanceKm" ? "distanceM" : (key as keyof EventFields)] = first;
    }
  }

  let distanceM: number | null = null;
  if (parsed.success && kindTakesDistance(parsed.data.kind)) {
    distanceM = parseDistanceKm(parsed.data.distanceKm);
    if (
      distanceM !== null &&
      !(distanceM >= EVENT_DISTANCE_M.min && distanceM <= EVENT_DISTANCE_M.max)
    ) {
      fieldErrors.distanceM = DISTANCE_MESSAGE;
    }
  }

  if (!parsed.success || Object.keys(fieldErrors).length > 0) {
    return {
      ok: false,
      error: { status: "error", message: "Please fix the highlighted fields.", fieldErrors },
    };
  }
  const { date, name, kind, notes } = parsed.data;
  return { ok: true, data: { date, name, kind, distanceM, notes: notes || null } };
}
