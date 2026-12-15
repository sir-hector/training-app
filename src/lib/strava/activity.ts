/**
 * Turning Strava's activity JSON into a `strava_activities` row. Pure, so it
 * is unit-tested without a database or network.
 */
import { z } from "zod";

/** Strava's `SportType` values (developers.strava.com/docs/reference/#api-models-SportType). */
export const SPORT_TYPES = [
  "AlpineSki",
  "BackcountrySki",
  "Badminton",
  "Basketball",
  "Canoeing",
  "Cricket",
  "Crossfit",
  "Dance",
  "EBikeRide",
  "Elliptical",
  "EMountainBikeRide",
  "Golf",
  "GravelRide",
  "Handcycle",
  "HighIntensityIntervalTraining",
  "Hike",
  "IceSkate",
  "InlineSkate",
  "Kayaking",
  "Kitesurf",
  "MountainBikeRide",
  "NordicSki",
  "Padel",
  "PhysicalTherapy",
  "Pickleball",
  "Pilates",
  "Racquetball",
  "Ride",
  "RockClimbing",
  "RollerSki",
  "Rowing",
  "Run",
  "Sail",
  "Skateboard",
  "Snowboard",
  "Snowshoe",
  "Soccer",
  "Squash",
  "StairStepper",
  "StandUpPaddling",
  "Surfing",
  "Swim",
  "TableTennis",
  "Tennis",
  "TrailRun",
  "Velomobile",
  "VirtualRide",
  "VirtualRow",
  "VirtualRun",
  "Volleyball",
  "Walk",
  "WeightTraining",
  "Wheelchair",
  "Windsurf",
  "Workout",
  "Yoga",
] as const;

export type SportType = (typeof SPORT_TYPES)[number];

/** What an unrecognised sport is stored as. */
export const FALLBACK_SPORT_TYPE: SportType = "Workout";

const SPORT_TYPE_SET: ReadonlySet<string> = new Set(SPORT_TYPES);

/**
 * The activity's sport: `sport_type` when Strava sent a known one, else the
 * deprecated `type` when that is known, else "Workout". Strava adds sport
 * types over time; an unknown one is kept as "Workout" rather than dropped.
 */
export function parseSportType(activity: { sport_type?: unknown; type?: unknown }): SportType {
  for (const candidate of [activity.sport_type, activity.type]) {
    if (typeof candidate === "string" && SPORT_TYPE_SET.has(candidate))
      return candidate as SportType;
  }
  return FALLBACK_SPORT_TYPE;
}

/** The fields we read from a `SummaryActivity` or `DetailedActivity`; others are ignored. */
const stravaActivitySchema = z.object({
  id: z.number().int().positive(),
  name: z.string().nullish(),
  sport_type: z.unknown().optional(),
  type: z.unknown().optional(),
  // "2018-02-16T06:52:54Z": local wall-clock time, labelled Z by Strava.
  start_date_local: z.string().regex(/^\d{4}-\d{2}-\d{2}T/),
  distance: z.number().nonnegative().nullish(),
  moving_time: z.number().nonnegative().nullish(),
  elapsed_time: z.number().nonnegative().nullish(),
});

export type StravaActivityRow = {
  id: number;
  startDateLocal: string;
  sportType: SportType;
  name: string;
  distanceM: number;
  movingTimeS: number;
  elapsedTimeS: number;
};

const NAME_MAX = 255;

/** A row for `strava_activities`, or null when Strava's JSON lacks what we need. */
export function parseActivity(json: unknown): StravaActivityRow | null {
  const parsed = stravaActivitySchema.safeParse(json);
  if (!parsed.success) return null;
  const a = parsed.data;
  return {
    id: a.id,
    // The athlete's local day, as written: no timezone conversion.
    startDateLocal: a.start_date_local.slice(0, 10),
    sportType: parseSportType(a),
    name: (a.name ?? "").trim().slice(0, NAME_MAX),
    distanceM: Math.round(a.distance ?? 0),
    movingTimeS: Math.round(a.moving_time ?? 0),
    elapsedTimeS: Math.round(a.elapsed_time ?? 0),
  };
}

/** "First Last" from Strava's summary athlete, falling back to "Strava athlete". */
export function athleteDisplayName(athlete: { firstname?: unknown; lastname?: unknown }): string {
  const parts = [athlete.firstname, athlete.lastname].filter(
    (p): p is string => typeof p === "string" && p.trim() !== "",
  );
  return parts.length > 0 ? parts.map((p) => p.trim()).join(" ") : "Strava athlete";
}
