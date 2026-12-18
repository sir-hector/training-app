/**
 * Single source of truth for event kinds (see CONTEXT.md, "Event"). Pure, so
 * the DB enum, the form, the calendar and the feed all read it. Add a kind
 * here and nowhere else (then `npm run db:generate` for the enum change).
 */
export const EVENT_KINDS = ["race", "test", "other"] as const;

export type EventKind = (typeof EVENT_KINDS)[number];

export const EVENT_KIND_LABEL: Record<EventKind, string> = {
  race: "Race",
  test: "Test",
  other: "Other",
};

/** Longest event name, in characters. */
export const EVENT_NAME_MAX_LENGTH = 80;
/** Longest event notes, in characters (same as a workout's). */
export const EVENT_NOTES_MAX_LENGTH = 2000;

/** A race's optional distance, in metres: entered in km, up to 1,000 km. */
export const EVENT_DISTANCE_M = { min: 1, max: 1_000_000 } as const;

/** Only a race takes a distance. */
export function kindTakesDistance(kind: EventKind): boolean {
  return kind === "race";
}

/** 42195 → "42.195 km", 10000 → "10 km", 21100 → "21.1 km". */
export function formatEventDistance(distanceM: number): string {
  const km = (distanceM / 1000).toFixed(3).replace(/\.?0+$/, "");
  return `${km} km`;
}
